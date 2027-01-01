const { shutdownTelemetry } = require('./telemetry');
const { createApp, logger, authenticate, authorize, apiLimiter } = require('./common');
const prisma = require('./db');
const { publish, consume, closeMessaging } = require('./messaging');
const { randomUUID } = require('crypto');
const app = createApp();
let httpServer;
app.use(apiLimiter);
app.use('/inventory', authenticate, authorize('admin'));
const demoProduct = '11111111-1111-4111-8111-111111111111';
async function seed() {
  await prisma.inventory.upsert({
    where: { productId: demoProduct },
    update: {},
    create: { productId: demoProduct, availableQuantity: 100, reservedQuantity: 0 },
  });
}
function makeEvent(type, evt) {
  return {
    eventId: randomUUID(),
    eventType: type,
    eventVersion: 1,
    aggregateId: evt.aggregateId,
    occurredAt: new Date().toISOString(),
    correlationId: evt.correlationId,
    data: evt.data,
  };
}
async function addOutbox(tx, evt) {
  await tx.outboxEvent.create({
    data: { id: evt.eventId, aggregateId: evt.aggregateId, eventType: evt.eventType, payload: evt },
  });
}
async function handle(evt) {
  try {
    await prisma.$transaction(
      async (tx) => {
        await tx.processedEvent.create({ data: { eventId: evt.eventId } });
        if (evt.eventType === 'inventory.reserve.requested') {
          const cancelled = await tx.reservation.findFirst({
            where: { orderId: evt.data.orderId, status: 'RELEASED' },
          });
          let ok = !cancelled;
          for (const item of evt.data.items || []) {
            const stock = await tx.inventory.findUnique({ where: { productId: item.productId } });
            if (!stock || stock.availableQuantity < item.quantity) {
              ok = false;
              break;
            }
          }
          if (ok) {
            for (const item of evt.data.items || []) {
              await tx.inventory.update({
                where: { productId: item.productId },
                data: {
                  availableQuantity: { decrement: item.quantity },
                  reservedQuantity: { increment: item.quantity },
                },
              });
              await tx.reservation.upsert({
                where: {
                  orderId_productId: { orderId: evt.data.orderId, productId: item.productId },
                },
                update: { status: 'RESERVED' },
                create: {
                  orderId: evt.data.orderId,
                  productId: item.productId,
                  quantity: item.quantity,
                  status: 'RESERVED',
                },
              });
            }
          }
          await addOutbox(
            tx,
            makeEvent(ok ? 'inventory.reserved' : 'inventory.reservation.failed', evt),
          );
        } else if (evt.eventType === 'inventory.release.requested') {
          const reservations = await tx.reservation.findMany({
            where: { orderId: evt.data.orderId, status: 'RESERVED' },
          });
          for (const r of reservations) {
            await tx.inventory.update({
              where: { productId: r.productId },
              data: {
                availableQuantity: { increment: r.quantity },
                reservedQuantity: { decrement: r.quantity },
              },
            });
            await tx.reservation.update({ where: { id: r.id }, data: { status: 'RELEASED' } });
          }
          for (const item of evt.data.items || []) {
            await tx.reservation.upsert({
              where: {
                orderId_productId: { orderId: evt.data.orderId, productId: item.productId },
              },
              update: { status: 'RELEASED' },
              create: {
                orderId: evt.data.orderId,
                productId: item.productId,
                quantity: item.quantity,
                status: 'RELEASED',
              },
            });
          }
          await addOutbox(tx, makeEvent('inventory.released', evt));
        }
      },
      { isolationLevel: 'Serializable' },
    );
  } catch (err) {
    if (
      err.code === 'P2002' &&
      (await prisma.processedEvent.findUnique({ where: { eventId: evt.eventId } }))
    )
      return;
    throw err;
  }
}
app.get('/inventory/:productId', async (req, res, next) => {
  try {
    const stock = await prisma.inventory.findUnique({ where: { productId: req.params.productId } });
    if (!stock) return res.status(404).json({ error: 'Inventory not found' });
    res.json(stock);
  } catch (e) {
    next(e);
  }
});
app.use((err, _req, res, _next) => {
  logger.error({ err }, 'request failed');
  res.status(500).json({ error: 'Internal server error' });
});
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
          'inventory outbox retry scheduled',
        );
      }
    }
  } catch (err) {
    logger.error({ err }, 'inventory outbox relay failed');
  } finally {
    relaying = false;
  }
}
async function start() {
  await seed();
  await consume(
    'inventory.commands',
    ['inventory.reserve.requested', 'inventory.release.requested'],
    handle,
  );
  setInterval(relayOutbox, 1000).unref();
  httpServer = app.listen(3000, () => logger.info('inventory-service listening on 3000'));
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
