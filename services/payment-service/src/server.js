require('./telemetry');
const { createApp, logger } = require('./common');
const prisma = require('./db');
const { publish, consume, closeMessaging } = require('./messaging');
const { randomUUID } = require('crypto');
const app = createApp();
app.get('/payments/:orderId', async (req, res, next) => {
  try { const p = await prisma.payment.findUnique({ where: { orderId: req.params.orderId } }); if (!p) return res.status(404).json({error:'Payment not found'}); res.json(p); }
  catch(e) { next(e); }
});
async function emit(type, evt, extra = {}) {
  await publish(type, { eventId: randomUUID(), eventType: type, eventVersion: 1, aggregateId: evt.aggregateId, occurredAt: new Date().toISOString(), correlationId: evt.correlationId, data: { ...evt.data, ...extra } });
}
async function handle(evt) {
  const duplicate = await prisma.processedEvent.findUnique({ where: { eventId: evt.eventId } });
  if (duplicate) return;
  await prisma.$transaction(async tx => { await tx.processedEvent.create({ data: { eventId: evt.eventId } }); });
  const orderId = evt.data.orderId;
  if (evt.eventType === 'order.created') {
    // Mock provider: amount ending in .13 simulates a decline.
    const failed = String(evt.data.amount).endsWith('.13');
    await prisma.payment.upsert({
      where: { orderId },
      update: { status: failed ? 'FAILED' : 'AUTHORIZED' },
      create: { orderId, amount: evt.data.amount, status: failed ? 'FAILED' : 'AUTHORIZED', providerReference: `mock-${orderId}` }
    });
    await emit(failed ? 'payment.authorization.failed' : 'payment.authorized', evt);
  } else if (evt.eventType === 'payment.capture.requested') {
    await prisma.payment.update({ where: { orderId }, data: { status: 'CAPTURED' } });
    await emit('payment.captured', evt);
  } else if (evt.eventType === 'payment.void.requested') {
    await prisma.payment.updateMany({ where: { orderId, status: 'AUTHORIZED' }, data: { status: 'VOIDED' } });
    await emit('payment.voided', evt);
  }
}
app.use((err, _req, res, _next) => { logger.error({ err }, 'request failed'); res.status(500).json({error:'Internal server error'}); });
async function start() {
  await consume('payment.commands', ['order.created', 'payment.capture.requested', 'payment.void.requested'], handle);
  app.listen(3000, () => logger.info('payment-service listening on 3000'));
}
start().catch(err => { logger.error({ err }, 'startup failed'); process.exit(1); });
process.on('SIGTERM', async () => { await closeMessaging(); await prisma.$disconnect(); process.exit(0); });
