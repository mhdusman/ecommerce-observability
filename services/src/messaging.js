const amqp = require("amqplib");
const { logger } = require("./common");
const EXCHANGE = "ecommerce.events";

let connection;
let channel;

async function getChannel() {
  if (channel) return channel;
  connection = await amqp.connect(
    process.env.RABBITMQ_URL || "amqp://guest:guest@rabbitmq:5672",
  );
  connection.on("close", () => {
    channel = null;
    connection = null;
  });
  channel = await connection.createConfirmChannel();
  await channel.assertExchange(EXCHANGE, "topic", { durable: true });
  return channel;
}

async function publish(routingKey, event) {
  const ch = await getChannel();
  await new Promise((resolve, reject) => {
    ch.publish(
      EXCHANGE,
      routingKey,
      Buffer.from(JSON.stringify(event)),
      {
        persistent: true,
        contentType: "application/json",
        messageId: event.eventId,
        headers: {
          correlationId: event.correlationId,
          traceparent: event.traceparent || undefined,
        },
      },
      (err) => (err ? reject(err) : resolve()),
    );
  });
}

async function consume(queue, routingKeys, handler) {
  const ch = await getChannel();
  await ch.assertQueue(`${queue}.dlq`, { durable: true });
  await ch.assertQueue(queue, {
    durable: true,
    arguments: {
      "x-dead-letter-exchange": "",
      "x-dead-letter-routing-key": `${queue}.dlq`,
    },
  });
  for (const key of routingKeys) await ch.bindQueue(queue, EXCHANGE, key);
  await ch.prefetch(10);
  await ch.consume(queue, async (msg) => {
    if (!msg) return;
    try {
      await handler(JSON.parse(msg.content.toString()), msg);
      ch.ack(msg);
    } catch (err) {
      logger.error({ err, queue }, "message processing failed");
      ch.nack(msg, false, false);
    }
  });
}

async function closeMessaging() {
  try {
    await channel?.close();
  } catch {}
  try {
    await connection?.close();
  } catch {}
}
module.exports = { publish, consume, closeMessaging, EXCHANGE };
