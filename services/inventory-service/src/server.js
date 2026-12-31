require('./telemetry');
const { createApp, logger } = require('./common');
const prisma = require('./db');
const { publish, consume, closeMessaging } = require('./messaging');
const { randomUUID } = require('crypto');
const app = createApp();
const demoProduct = '11111111-1111-4111-8111-111111111111';
async function seed() {
  await prisma.inventory.upsert({ where: { productId: demoProduct }, update: {}, create: { productId: demoProduct, availableQuantity: 100, reservedQuantity: 0 } });
}
async function emit(type, evt) {
  await publish(type, { eventId: randomUUID(), eventType: type, eventVersion: 1, aggregateId: evt.aggregateId, occurredAt: new Date().toISOString(), correlationId: evt.correlationId, data: evt.data });
}
async function handle(evt) {
  if (await prisma.processedEvent.findUnique({ where: { eventId: evt.eventId } })) return;
  await prisma.$transaction(async tx => {
    await tx.processedEvent.create({ data: { eventId: evt.eventId } });
    if (evt.eventType === 'inventory.reserve.requested') {
      let ok = true;
      for (const item of evt.data.items || []) {
        const stock = await tx.inventory.findUnique({ where: { productId: item.productId } });
        if (!stock || stock.availableQuantity < item.quantity) { ok = false; break; }
      }
      if (ok) {
        for (const item of evt.data.items || []) {
          await tx.inventory.update({ where: { productId: item.productId }, data: { availableQuantity: { decrement: item.quantity }, reservedQuantity: { increment: item.quantity } } });
          await tx.reservation.upsert({ where: { orderId_productId: { orderId: evt.data.orderId, productId: item.productId } }, update: { status: 'RESERVED' }, create: { orderId: evt.data.orderId, productId: item.productId, quantity: item.quantity, status: 'RESERVED' } });
        }
      }
      // Emit after transaction commit below.
      evt._result = ok;
    } else if (evt.eventType === 'inventory.release.requested') {
      const reservations = await tx.reservation.findMany({ where: { orderId: evt.data.orderId, status: 'RESERVED' } });
      for (const r of reservations) {
        await tx.inventory.update({ where: { productId: r.productId }, data: { availableQuantity: { increment: r.quantity }, reservedQuantity: { decrement: r.quantity } } });
        await tx.reservation.update({ where: { id: r.id }, data: { status: 'RELEASED' } });
      }
    }
  });
  if (evt.eventType === 'inventory.reserve.requested') await emit(evt._result ? 'inventory.reserved' : 'inventory.reservation.failed', evt);
  if (evt.eventType === 'inventory.release.requested') await emit('inventory.released', evt);
}
app.get('/inventory/:productId', async (req, res, next) => {
  try { const stock = await prisma.inventory.findUnique({ where: { productId: req.params.productId } }); if (!stock) return res.status(404).json({error:'Inventory not found'}); res.json(stock); }
  catch(e) { next(e); }
});
app.use((err, _req, res, _next) => { logger.error({ err }, 'request failed'); res.status(500).json({error:'Internal server error'}); });
async function start() { await seed(); await consume('inventory.commands', ['inventory.reserve.requested', 'inventory.release.requested'], handle); app.listen(3000, () => logger.info('inventory-service listening on 3000')); }
start().catch(err => { logger.error({ err }, 'startup failed'); process.exit(1); });
process.on('SIGTERM', async () => { await closeMessaging(); await prisma.$disconnect(); process.exit(0); });
