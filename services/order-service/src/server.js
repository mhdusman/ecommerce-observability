require('./telemetry');
const { createApp, logger } = require('./common');
const prisma = require('./db');
const { publish, consume, closeMessaging } = require('./messaging');
const { randomUUID } = require('crypto');
const app = createApp();

function event(eventType, orderId, data, correlationId = orderId) {
  return { eventId: randomUUID(), eventType, eventVersion: 1, aggregateId: orderId, occurredAt: new Date().toISOString(), correlationId, data };
}
async function addOutbox(tx, evt) {
  await tx.outboxEvent.create({ data: { id: evt.eventId, aggregateId: evt.aggregateId, eventType: evt.eventType, payload: evt } });
}
app.post('/orders', async (req, res, next) => {
  try {
    const key = req.header('Idempotency-Key');
    if (!key) return res.status(400).json({ error: 'Idempotency-Key header is required' });
    const existing = await prisma.idempotencyKey.findUnique({ where: { key } });
    if (existing) {
      const order = await prisma.order.findUnique({ where: { id: existing.orderId }, include: { items: true } });
      return res.status(202).json(order);
    }
    const { customerId, items, currency = 'USD' } = req.body;
    if (!customerId || !Array.isArray(items) || !items.length) return res.status(400).json({ error: 'customerId and items are required' });
    const productIds = items.map(i => i.productId);
    const products = await Promise.all(productIds.map(async id => {
      const r = await fetch(`${process.env.PRODUCT_SERVICE_URL || 'http://product-service:3000'}/products/${id}`);
      if (!r.ok) throw new Error(`Product ${id} unavailable`);
      return r.json();
    }));
    const productMap = new Map(products.map(p => [p.id, p]));
    const total = items.reduce((sum, item) => sum + Number(productMap.get(item.productId).price) * item.quantity, 0);
    const orderId = randomUUID();
    const evt = event('order.created', orderId, {
      orderId, customerId, amount: total.toFixed(2), currency,
      items: items.map(i => ({ productId: i.productId, quantity: i.quantity, unitPrice: String(productMap.get(i.productId).price) }))
    });
    const order = await prisma.$transaction(async tx => {
      const created = await tx.order.create({
        data: {
          id: orderId, customerId, totalAmount: total.toFixed(2), currency, status: 'PENDING',
          items: { create: items.map(i => ({ productId: i.productId, quantity: i.quantity, unitPrice: String(productMap.get(i.productId).price) })) }
        }, include: { items: true }
      });
      await tx.idempotencyKey.create({ data: { key, orderId } });
      await addOutbox(tx, evt);
      return created;
    });
    res.status(202).json(order);
  } catch (e) { next(e); }
});
app.get('/orders', async (req, res, next) => {
  try { res.json(await prisma.order.findMany({ where: { customerId: req.query.customerId || undefined }, include: { items: true }, orderBy: { createdAt: 'desc' }, take: 100 })); }
  catch (e) { next(e); }
});
app.get('/orders/:id', async (req, res, next) => {
  try {
    const order = await prisma.order.findUnique({ where: { id: req.params.id }, include: { items: true } });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    res.json(order);
  } catch (e) { next(e); }
});
app.get('/orders/:id/status', async (req, res, next) => {
  try {
    const order = await prisma.order.findUnique({ where: { id: req.params.id }, select: { id: true, status: true, updatedAt: true } });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    res.json(order);
  } catch (e) { next(e); }
});

async function updateOrder(orderId, status, outgoingType, data) {
  const evt = event(outgoingType, orderId, data);
  await prisma.$transaction(async tx => {
    await tx.order.update({ where: { id: orderId }, data: { status } });
    await addOutbox(tx, evt);
  });
}
async function handleSagaMessage(evt) {
  const orderId = evt.data.orderId || evt.aggregateId;
  const exists = await prisma.processedEvent.findUnique({ where: { eventId: evt.eventId } });
  if (exists) return;
  await prisma.$transaction(async tx => {
    await tx.processedEvent.create({ data: { eventId: evt.eventId } });
    const data = evt.data;
    if (evt.eventType === 'payment.authorized') {
      await tx.order.update({ where: { id: orderId }, data: { status: 'PAYMENT_AUTHORIZED' } });
      const next = event('inventory.reserve.requested', orderId, data);
      await addOutbox(tx, next);
    } else if (evt.eventType === 'payment.authorization.failed') {
      await tx.order.update({ where: { id: orderId }, data: { status: 'FAILED' } });
      await addOutbox(tx, event('order.failed', orderId, data));
    } else if (evt.eventType === 'inventory.reserved') {
      await tx.order.update({ where: { id: orderId }, data: { status: 'INVENTORY_RESERVED' } });
      await addOutbox(tx, event('payment.capture.requested', orderId, data));
    } else if (evt.eventType === 'inventory.reservation.failed') {
      await tx.order.update({ where: { id: orderId }, data: { status: 'FAILED' } });
      await addOutbox(tx, event('payment.void.requested', orderId, data));
    } else if (evt.eventType === 'payment.captured') {
      await tx.order.update({ where: { id: orderId }, data: { status: 'CONFIRMED' } });
      await addOutbox(tx, event('order.confirmed', orderId, data));
    } else if (evt.eventType === 'payment.capture.failed') {
      await tx.order.update({ where: { id: orderId }, data: { status: 'FAILED' } });
      await addOutbox(tx, event('inventory.release.requested', orderId, data));
      await addOutbox(tx, event('payment.void.requested', orderId, data));
      await addOutbox(tx, event('order.failed', orderId, data));
    }
  });
}
app.use((err, _req, res, _next) => { logger.error({ err }, 'request failed'); res.status(500).json({ error: 'Internal server error' }); });

let relayRunning = false;
async function relayOutbox() {
  if (relayRunning) return;
  relayRunning = true;
  try {
    const pending = await prisma.outboxEvent.findMany({ where: { publishedAt: null }, orderBy: { createdAt: 'asc' }, take: 20 });
    for (const row of pending) {
      await publish(row.eventType, row.payload);
      await prisma.outboxEvent.update({ where: { id: row.id }, data: { publishedAt: new Date(), attempts: { increment: 1 } } });
    }
  } catch (err) { logger.error({ err }, 'outbox relay error'); }
  finally { relayRunning = false; }
}
async function start() {
  await consume('order.saga', ['payment.authorized', 'payment.authorization.failed', 'inventory.reserved', 'inventory.reservation.failed', 'payment.captured', 'payment.capture.failed'], handleSagaMessage);
  setInterval(relayOutbox, 1000).unref();
  app.listen(3000, () => logger.info('order-service listening on 3000'));
}
start().catch(err => { logger.error({ err }, 'startup failed'); process.exit(1); });
process.on('SIGTERM', async () => { await closeMessaging(); await prisma.$disconnect(); process.exit(0); });
