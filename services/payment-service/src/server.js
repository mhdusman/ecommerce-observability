const { shutdownTelemetry } = require('./telemetry');
const { createApp, logger, authenticate, authorize, apiLimiter } = require('./common');
const prisma = require('./db');
const { publish, consume, closeMessaging } = require('./messaging');
const { randomUUID } = require('crypto');
const { createProvider } = require('./provider');
const provider = createProvider();
const app = createApp();
let httpServer;
app.use(apiLimiter);
app.use('/payments', authenticate, authorize('admin'));
app.get('/payments/:orderId', async (req, res, next) => {
  try {
    const p = await prisma.payment.findUnique({ where: { orderId: req.params.orderId } });
    if (!p) return res.status(404).json({ error: 'Payment not found' });
    res.json(p);
  } catch (e) {
    next(e);
  }
});
function makeEvent(type, evt, extra = {}) {
  return {
    eventId: randomUUID(),
    eventType: type,
    eventVersion: 1,
    aggregateId: evt.aggregateId,
    occurredAt: new Date().toISOString(),
    correlationId: evt.correlationId,
    data: { ...evt.data, ...extra },
  };
}
async function addOutbox(tx, evt) {
  await tx.outboxEvent.create({
    data: { id: evt.eventId, aggregateId: evt.aggregateId, eventType: evt.eventType, payload: evt },
  });
}
async function markProcessed(tx, eventId) {
  await tx.processedEvent.create({ data: { eventId } });
}
async function handle(evt) {
  const orderId = evt.data.orderId;
  if (await prisma.processedEvent.findUnique({ where: { eventId: evt.eventId } })) return;
  if (evt.eventType === 'order.created') {
    let payment = await prisma.payment.findUnique({ where: { orderId } });
    if (payment && ['VOIDED', 'REFUNDED', 'FAILED'].includes(payment.status)) {
      await markProcessed(prisma, evt.eventId);
      return;
    }
    await prisma.payment.upsert({
      where: { orderId },
      update: {},
      create: { orderId, amount: evt.data.amount, status: 'PENDING' },
    });
    let result;
    try {
      result = await provider.authorize({
        amount: evt.data.amount,
        currency: evt.data.currency,
        paymentMethodId: evt.data.paymentMethodId,
        orderId,
      });
    } catch (err) {
      const decline =
        err.message === 'mock_decline' ||
        err.message === 'payment_method_required' ||
        err.type === 'StripeCardError' ||
        err.code === 'card_declined';
      if (!decline) throw err;
      await prisma.$transaction(async (tx) => {
        const changed = await tx.payment.updateMany({
          where: { orderId, status: 'PENDING' },
          data: { status: 'FAILED' },
        });
        await markProcessed(tx, evt.eventId);
        if (changed.count)
          await addOutbox(
            tx,
            makeEvent('payment.authorization.failed', evt, { reason: err.message }),
          );
      });
      return;
    }
    const changed = await prisma.$transaction(async (tx) => {
      await markProcessed(tx, evt.eventId);
      const update = await tx.payment.updateMany({
        where: { orderId, status: 'PENDING' },
        data: { status: 'AUTHORIZED', providerReference: result.reference },
      });
      if (update.count)
        await addOutbox(
          tx,
          makeEvent('payment.authorized', evt, { providerReference: result.reference }),
        );
      else
        await tx.payment.updateMany({
          where: { orderId, status: 'VOIDED' },
          data: { providerReference: result.reference },
        });
      return update.count;
    });
    // A timeout/cancel may have arrived while the provider call was in flight.
    if (!changed) {
      await provider.void(result.reference, orderId);
      logger.warn(
        { order_id: orderId },
        'late authorization immediately voided after saga cancellation',
      );
    }
  } else if (evt.eventType === 'payment.capture.requested') {
    const payment = await prisma.payment.findUnique({ where: { orderId } });
    if (!payment) throw new Error('payment_not_found');
    if (['VOIDED', 'REFUNDED', 'FAILED', 'CAPTURED'].includes(payment.status)) {
      await markProcessed(prisma, evt.eventId).catch((e) => {
        if (e.code !== 'P2002') throw e;
      });
      return;
    }
    if (payment.status !== 'AUTHORIZED')
      throw new Error(`payment_not_authorized:${payment.status}`);
    let result;
    try {
      result = await provider.capture(payment.providerReference, orderId);
    } catch (err) {
      if (err.type !== 'StripeCardError' && err.code !== 'card_declined') throw err;
      await prisma.$transaction(async (tx) => {
        await markProcessed(tx, evt.eventId);
        await addOutbox(tx, makeEvent('payment.capture.failed', evt, { reason: err.message }));
      });
      return;
    }
    if (result.status !== 'CAPTURED') throw new Error(`capture_not_final:${result.status}`);
    const changed = await prisma.$transaction(async (tx) => {
      await markProcessed(tx, evt.eventId);
      const update = await tx.payment.updateMany({
        where: { orderId, status: 'AUTHORIZED' },
        data: { status: 'CAPTURED' },
      });
      if (update.count)
        await addOutbox(
          tx,
          makeEvent('payment.captured', evt, { providerReference: result.reference }),
        );
      return update.count;
    });
    if (!changed) {
      await provider.refund(result.reference, orderId);
      await prisma.payment.updateMany({
        where: { orderId, status: 'VOIDED' },
        data: { status: 'REFUNDED' },
      });
      logger.warn({ order_id: orderId }, 'late capture refunded after saga cancellation');
    }
  } else if (evt.eventType === 'payment.void.requested') {
    const payment = await prisma.payment.findUnique({ where: { orderId } });
    let finalStatus = payment?.status || 'VOIDED';
    if (payment?.status === 'AUTHORIZED') {
      await provider.void(payment.providerReference, orderId);
      finalStatus = 'VOIDED';
    } else if (payment?.status === 'CAPTURED') {
      await provider.refund(payment.providerReference, orderId);
      finalStatus = 'REFUNDED';
    } else if (payment?.status === 'PENDING' || !payment) {
      finalStatus = 'VOIDED';
    }
    await prisma
      .$transaction(async (tx) => {
        if (!payment)
          await tx.payment.create({
            data: { orderId, amount: evt.data.amount || '0.00', status: 'VOIDED' },
          });
        else if (['AUTHORIZED', 'CAPTURED', 'PENDING'].includes(payment.status))
          await tx.payment.update({ where: { orderId }, data: { status: finalStatus } });
        await markProcessed(tx, evt.eventId);
        await addOutbox(tx, makeEvent('payment.voided', evt, { paymentStatus: finalStatus }));
      })
      .catch(async (e) => {
        if (
          e.code === 'P2002' &&
          (await prisma.processedEvent.findUnique({ where: { eventId: evt.eventId } }))
        )
          return;
        throw e;
      });
  }
}
let relaying = false;
async function relayOutbox() {
  if (relaying) return;
  relaying = true;
  try {
    const rows = await prisma.outboxEvent.findMany({
      where: { publishedAt: null, nextAttemptAt: { lte: new Date() } },
      orderBy: { createdAt: 'asc' },
      take: 50,
    });
    for (const row of rows) {
      try {
        await publish(row.eventType, row.payload);
        await prisma.outboxEvent.update({
          where: { id: row.id },
          data: { publishedAt: new Date(), attempts: { increment: 1 }, lastError: null },
        });
      } catch (err) {
        const delay = Math.min(60000, 1000 * 2 ** Math.min(row.attempts, 6));
        await prisma.outboxEvent.update({
          where: { id: row.id },
          data: {
            attempts: { increment: 1 },
            nextAttemptAt: new Date(Date.now() + delay),
            lastError: String(err.message).slice(0, 1000),
          },
        });
        logger.error(
          { err, event_id: row.id, retry_in_ms: delay },
          'payment outbox retry scheduled',
        );
      }
    }
  } catch (err) {
    logger.error({ err }, 'payment outbox relay failed');
  } finally {
    relaying = false;
  }
}
app.use((err, _req, res, _next) => {
  logger.error({ err }, 'request failed');
  res.status(500).json({ error: 'Internal server error' });
});
async function start() {
  await consume(
    'payment.commands',
    ['order.created', 'payment.capture.requested', 'payment.void.requested'],
    handle,
  );
  setInterval(relayOutbox, 1000).unref();
  httpServer = app.listen(3000, () =>
    logger.info(
      { provider: process.env.PAYMENT_PROVIDER || 'stripe' },
      'payment-service listening',
    ),
  );
}
start().catch((err) => {
  logger.error({ err }, 'startup failed');
  process.exit(1);
});
process.on('SIGTERM', async () => {
  if (httpServer) await new Promise((resolve) => httpServer.close(resolve));
  await closeMessaging();
  await prisma.$disconnect();
  await shutdownTelemetry();
  process.exit(0);
});
