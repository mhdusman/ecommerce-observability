const { shutdownTelemetry } = require('./telemetry');
const { createApp, logger, authenticate, authorize, apiLimiter } = require('./common');
const prisma = require('./db');
const { publish, consume, closeMessaging } = require('./messaging');
const { randomUUID } = require('crypto');
const Redis = require('ioredis');
const redisPublisher = new Redis(process.env.REDIS_URL || 'redis://redis:6379');
const app = createApp();
let httpServer;
app.use(apiLimiter);
app.use('/orders', authenticate, authorize('customer', 'admin'));

function event(eventType, orderId, data, correlationId = orderId) {
  return {
    eventId: randomUUID(),
    eventType,
    eventVersion: 1,
    aggregateId: orderId,
    occurredAt: new Date().toISOString(),
    correlationId,
    data,
  };
}
async function addOutbox(tx, evt) {
  await tx.outboxEvent.create({
    data: {
      id: evt.eventId,
      aggregateId: evt.aggregateId,
      eventType: evt.eventType,
      payload: evt,
    },
  });
}
app.post('/orders', async (req, res, next) => {
  try {
    const key = req.header('Idempotency-Key');
    if (!key) return res.status(400).json({ error: 'Idempotency-Key header is required' });
    if (key.length < 8 || key.length > 128)
      return res.status(400).json({ error: 'Idempotency-Key must be 8 to 128 characters' });
    const existing = await prisma.idempotencyKey.findUnique({ where: { key } });
    if (existing) {
      const order = await prisma.order.findUnique({
        where: { id: existing.orderId },
        include: { items: true },
      });
      if (!order || (req.user.role !== 'admin' && order.customerId !== req.user.sub))
        return res.status(409).json({ error: 'Idempotency-Key already belongs to another order' });
      return res.status(202).json(order);
    }
    const { items, currency = 'USD', paymentMethodId } = req.body || {};
    const customerId = req.user.sub;
    if (!paymentMethodId && process.env.PAYMENT_PROVIDER !== 'mock')
      return res.status(400).json({ error: 'paymentMethodId is required for card payments' });
    if (!customerId || !Array.isArray(items) || !items.length)
      return res.status(400).json({ error: 'Authenticated customer and items are required' });
    if (
      items.length > 50 ||
      items.some(
        (i) => !i.productId || !Number.isInteger(i.quantity) || i.quantity < 1 || i.quantity > 20,
      )
    )
      return res.status(400).json({
        error: 'Each item needs a productId and integer quantity from 1 to 20',
      });
    if (!/^[A-Z]{3}$/.test(currency))
      return res.status(400).json({ error: 'currency must be a three-letter uppercase code' });
    const productIds = items.map((i) => i.productId);
    const products = await Promise.all(
      productIds.map(async (id) => {
        const r = await fetch(
          `${process.env.PRODUCT_SERVICE_URL || 'http://product-service:3000'}/products/${id}`,
          { headers: { authorization: req.headers.authorization } },
        );
        if (!r.ok) throw new Error(`Product ${id} unavailable`);
        return r.json();
      }),
    );
    const productMap = new Map(products.map((p) => [p.id, p]));
    const total = items.reduce(
      (sum, item) => sum + Number(productMap.get(item.productId).price) * item.quantity,
      0,
    );
    const orderId = randomUUID();
    const evt = event('order.created', orderId, {
      orderId,
      customerId,
      amount: total.toFixed(2),
      currency,
      paymentMethodId,
      items: items.map((i) => ({
        productId: i.productId,
        quantity: i.quantity,
        unitPrice: String(productMap.get(i.productId).price),
      })),
    });
    const order = await prisma.$transaction(async (tx) => {
      const created = await tx.order.create({
        data: {
          id: orderId,
          customerId,
          totalAmount: total.toFixed(2),
          currency,
          status: 'PENDING',
          items: {
            create: items.map((i) => ({
              productId: i.productId,
              quantity: i.quantity,
              unitPrice: String(productMap.get(i.productId).price),
            })),
          },
        },
        include: { items: true },
      });
      await tx.idempotencyKey.create({ data: { key, orderId } });
      await addOutbox(tx, evt);
      return created;
    });
    res.status(202).json(order);
  } catch (e) {
    next(e);
  }
});
app.get('/orders', async (req, res, next) => {
  try {
    res.json(
      await prisma.order.findMany({
        where: {
          customerId: req.user.role === 'admin' ? req.query.customerId || undefined : req.user.sub,
        },
        include: { items: true },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
    );
  } catch (e) {
    next(e);
  }
});
app.get('/orders/:id', async (req, res, next) => {
  try {
    const order = await prisma.order.findUnique({
      where: { id: req.params.id },
      include: { items: true },
    });
    if (order && req.user.role !== 'admin' && order.customerId !== req.user.sub)
      return res.sendStatus(403);
    if (!order) return res.status(404).json({ error: 'Order not found' });
    res.json(order);
  } catch (e) {
    next(e);
  }
});
app.get('/orders/:id/status', async (req, res, next) => {
  try {
    const order = await prisma.order.findUnique({
      where: { id: req.params.id },
      select: { id: true, customerId: true, status: true, updatedAt: true },
    });
    if (order && req.user.role !== 'admin' && order.customerId !== req.user.sub)
      return res.sendStatus(403);
    if (!order) return res.status(404).json({ error: 'Order not found' });
    res.json(order);
  } catch (e) {
    next(e);
  }
});

async function updateOrder(orderId, status, outgoingType, data) {
  const evt = event(outgoingType, orderId, data);
  await prisma.$transaction(async (tx) => {
    await tx.order.update({ where: { id: orderId }, data: { status } });
    await addOutbox(tx, evt);
  });
}
async function handleSagaMessage(evt) {
  const orderId = evt.data.orderId || evt.aggregateId;
  const exists = await prisma.processedEvent.findUnique({
    where: { eventId: evt.eventId },
  });
  if (exists) return;
  await prisma.$transaction(async (tx) => {
    await tx.processedEvent.create({ data: { eventId: evt.eventId } });
    const data = evt.data;
    if (evt.eventType === 'payment.authorized') {
      const changed = await tx.order.updateMany({
        where: { id: orderId, status: 'PENDING' },
        data: { status: 'PAYMENT_AUTHORIZED' },
      });
      if (changed.count) {
        const next = event('inventory.reserve.requested', orderId, data);
        await addOutbox(tx, next);
      }
    } else if (evt.eventType === 'payment.authorization.failed') {
      await tx.order.update({
        where: { id: orderId },
        data: { status: 'FAILED' },
      });
      await addOutbox(tx, event('order.failed', orderId, data));
    } else if (evt.eventType === 'inventory.reserved') {
      const changed = await tx.order.updateMany({
        where: { id: orderId, status: 'PAYMENT_AUTHORIZED' },
        data: { status: 'INVENTORY_RESERVED' },
      });
      if (changed.count) await addOutbox(tx, event('payment.capture.requested', orderId, data));
    } else if (evt.eventType === 'inventory.reservation.failed') {
      await tx.order.update({
        where: { id: orderId },
        data: { status: 'FAILED' },
      });
      await addOutbox(tx, event('payment.void.requested', orderId, data));
    } else if (evt.eventType === 'payment.captured') {
      const changed = await tx.order.updateMany({
        where: { id: orderId, status: 'INVENTORY_RESERVED' },
        data: { status: 'CONFIRMED' },
      });
      if (changed.count) await addOutbox(tx, event('order.confirmed', orderId, data));
    } else if (evt.eventType === 'payment.capture.failed') {
      await tx.order.update({
        where: { id: orderId },
        data: { status: 'FAILED' },
      });
      await addOutbox(tx, event('inventory.release.requested', orderId, data));
      await addOutbox(tx, event('payment.void.requested', orderId, data));
      await addOutbox(tx, event('order.failed', orderId, data));
    }
  });
}
app.use((err, _req, res, _next) => {
  logger.error({ err }, 'request failed');
  res.status(500).json({ error: 'Internal server error' });
});

let relayRunning = false;
async function relayOutbox() {
  if (relayRunning) return;
  relayRunning = true;
  try {
    const pending = await prisma.outboxEvent.findMany({
      where: { publishedAt: null, nextAttemptAt: { lte: new Date() } },
      orderBy: { createdAt: 'asc' },
      take: 20,
    });
    for (const row of pending) {
      try {
        await publish(row.eventType, row.payload);
        if (row.eventType.startsWith('order.'))
          await redisPublisher.publish('order-updates', JSON.stringify(row.payload));
        await prisma.outboxEvent.update({
          where: { id: row.id },
          data: {
            publishedAt: new Date(),
            attempts: { increment: 1 },
            lastError: null,
          },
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
          {
            err,
            event_id: row.id,
            attempts: row.attempts + 1,
            retry_in_ms: delay,
          },
          'outbox publish failed; scheduled retry',
        );
      }
    }
  } catch (err) {
    logger.error({ err }, 'outbox relay query failed');
  } finally {
    relayRunning = false;
  }
}
async function reconcileStuckSagas() {
  const cutoff = new Date(Date.now() - Number(process.env.SAGA_TIMEOUT_MS || 900000));
  const stuck = await prisma.order.findMany({
    where: {
      status: { in: ['PENDING', 'PAYMENT_AUTHORIZED', 'INVENTORY_RESERVED'] },
      updatedAt: { lt: cutoff },
    },
    take: 100,
    include: { items: true },
  });
  for (const order of stuck) {
    await prisma.$transaction(async (tx) => {
      const changed = await tx.order.updateMany({
        where: {
          id: order.id,
          status: order.status,
          updatedAt: { lt: cutoff },
        },
        data: { status: 'FAILED' },
      });
      if (!changed.count) return;
      const data = {
        orderId: order.id,
        customerId: order.customerId,
        amount: String(order.totalAmount),
        currency: order.currency,
        reason: 'saga_timeout',
        items: order.items.map((i) => ({
          productId: i.productId,
          quantity: i.quantity,
        })),
      };
      await addOutbox(tx, event('payment.void.requested', order.id, data));
      await addOutbox(tx, event('inventory.release.requested', order.id, data));
      await addOutbox(tx, event('order.failed', order.id, data));
    });
    logger.error(
      { order_id: order.id, status: order.status },
      'saga timeout reconciled; compensation requested',
    );
  }
}
async function start() {
  await consume(
    'order.saga',
    [
      'payment.authorized',
      'payment.authorization.failed',
      'inventory.reserved',
      'inventory.reservation.failed',
      'payment.captured',
      'payment.capture.failed',
    ],
    handleSagaMessage,
  );
  setInterval(relayOutbox, 1000).unref();
  setInterval(reconcileStuckSagas, 60000).unref();
  httpServer = app.listen(3000, () => logger.info('order-service listening on 3000'));
}
start().catch((err) => {
  logger.error({ err }, 'startup failed');
  process.exit(1);
});
process.on('SIGTERM', async () => {
  if (httpServer) await new Promise((resolve) => httpServer.close(resolve));
  await closeMessaging();
  await redisPublisher.quit();
  await prisma.$disconnect();
  await shutdownTelemetry();
  process.exit(0);
});
