const amqp = require('amqplib');
const { logger } = require('./common');
const EXCHANGE = 'ecommerce.events';
const RETRIES = [5000, 30000, 120000];
let connection = null,
  channel = null,
  connecting = null,
  reconnectTimer = null,
  closing = false;
const registrations = [];
function confirmPublish(ch, exchange, key, body, options) {
  return new Promise((resolve, reject) => {
    ch.publish(exchange, key, body, options, (err) => (err ? reject(err) : resolve()));
  });
}
async function attachConsumer(ch, registration) {
  if (registration.channel === ch) return;
  const { queue, routingKeys } = registration;
  await ch.assertQueue(`${queue}.dlq`, { durable: true });
  await ch.assertQueue(queue, { durable: true });
  for (const delay of RETRIES) {
    await ch.assertQueue(`${queue}.retry.${delay}`, {
      durable: true,
      arguments: { 'x-message-ttl': delay, 'x-dead-letter-exchange': EXCHANGE },
    });
  }
  for (const key of routingKeys) await ch.bindQueue(queue, EXCHANGE, key);
  await ch.prefetch(Number(process.env.RABBITMQ_PREFETCH || 5));
  await ch.consume(queue, async (msg) => {
    if (!msg) return;
    try {
      await registration.handler(JSON.parse(msg.content.toString()), msg);
      ch.ack(msg);
    } catch (err) {
      const attempts = Number(msg.properties.headers?.['x-retry-count'] || 0);
      logger.error({ err, queue, attempts }, 'message processing failed');
      try {
        if (attempts < RETRIES.length) {
          const delay = RETRIES[attempts];
          const routingKey = msg.fields.routingKey;
          const safeKey = routingKey.replace(/[^a-zA-Z0-9_.-]/g, '_');
          await confirmPublish(ch, '', `${queue}.retry.${delay}.${safeKey}`, msg.content, {
            persistent: true,
            contentType: 'application/json',
            headers: {
              ...msg.properties.headers,
              'x-retry-count': attempts + 1,
            },
            messageId: msg.properties.messageId,
            correlationId: msg.properties.correlationId,
          });
        } else
          await confirmPublish(ch, '', `${queue}.dlq`, msg.content, {
            persistent: true,
            contentType: 'application/json',
            headers: {
              ...msg.properties.headers,
              'x-final-error': String(err.message).slice(0, 200),
            },
            messageId: msg.properties.messageId,
          });
        ch.ack(msg);
      } catch (publishErr) {
        logger.error({ err: publishErr, queue }, 'retry publish failed; requeue original');
        try {
          ch.nack(msg, false, true);
        } catch {}
      }
    }
  });
  registration.channel = ch;
}
async function getChannel() {
  if (channel) return channel;
  if (connecting) return connecting;
  if (closing) throw new Error('RabbitMQ client is shutting down');
  connecting = (async () => {
    if (!process.env.RABBITMQ_URL)
      throw new Error(
        'RABBITMQ_URL must be configured through a secret-backed environment variable',
      );
    const conn = await amqp.connect(process.env.RABBITMQ_URL);
    connection = conn;
    conn.on('error', (err) => logger.error({ err }, 'RabbitMQ connection error'));
    conn.on('close', () => {
      connection = null;
      channel = null;
      for (const r of registrations) r.channel = null;
      logger.warn('RabbitMQ connection closed; reconnect scheduled');
    });
    const ch = await conn.createConfirmChannel();
    channel = ch;
    ch.on('error', (err) => logger.error({ err }, 'RabbitMQ channel error'));
    ch.on('close', () => {
      if (channel === ch) channel = null;
      for (const r of registrations) if (r.channel === ch) r.channel = null;
    });
    await ch.assertExchange(EXCHANGE, 'topic', { durable: true });
    for (const r of registrations) await attachConsumer(ch, r);
    return ch;
  })();
  try {
    return await connecting;
  } finally {
    connecting = null;
  }
}
async function publish(key, event) {
  const ch = await getChannel();
  await confirmPublish(ch, EXCHANGE, key, Buffer.from(JSON.stringify(event)), {
    persistent: true,
    contentType: 'application/json',
    messageId: event.eventId,
    headers: {
      correlationId: event.correlationId,
      traceparent: event.traceparent || undefined,
    },
  });
}
async function consume(queue, routingKeys, handler) {
  const registration = { queue, routingKeys, handler, channel: null };
  registrations.push(registration);
  try {
    const ch = await getChannel();
    await attachConsumer(ch, registration);
  } catch (err) {
    registrations.splice(registrations.indexOf(registration), 1);
    throw err;
  }
  if (!reconnectTimer) {
    reconnectTimer = setInterval(() => {
      if (!closing && registrations.length && !channel)
        getChannel().catch((err) => logger.error({ err }, 'RabbitMQ reconnect attempt failed'));
    }, 5000);
    reconnectTimer.unref();
  }
}
async function closeMessaging() {
  closing = true;
  if (reconnectTimer) clearInterval(reconnectTimer);
  try {
    await channel?.close();
  } catch {}
  try {
    await connection?.close();
  } catch {}
  channel = null;
  connection = null;
}
module.exports = { publish, consume, closeMessaging, EXCHANGE };
