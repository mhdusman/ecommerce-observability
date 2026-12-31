require('./telemetry');
const { createApp, logger } = require('./common');
const { consume, closeMessaging } = require('./messaging');
const app = createApp();
async function start() {
  await consume('notifications', ['order.confirmed', 'order.failed'], async evt => {
    logger.info({ event_id: evt.eventId, order_id: evt.data.orderId, event_type: evt.eventType }, 'customer notification (demo)');
  });
  app.listen(3000, () => logger.info('notification-service listening on 3000'));
}
start().catch(err => { logger.error({ err }, 'startup failed'); process.exit(1); });
process.on('SIGTERM', async () => { await closeMessaging(); process.exit(0); });
