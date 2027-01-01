const { shutdownTelemetry } = require('./telemetry');
const { createApp, logger } = require('./common');
const { consume, closeMessaging } = require('./messaging');
const app = createApp();
let httpServer;
async function start() {
  await consume('notifications', ['order.confirmed', 'order.failed'], async (evt) => {
    logger.info(
      { event_id: evt.eventId, order_id: evt.data.orderId, event_type: evt.eventType },
      'customer notification (demo)',
    );
  });
  httpServer = app.listen(3000, () => logger.info('notification-service listening on 3000'));
}
start().catch((err) => {
  logger.error({ err }, 'startup failed');
  process.exit(1);
});
process.on('SIGTERM', async () => {
  if (httpServer) await new Promise((resolve) => httpServer.close(resolve));
  await closeMessaging();
  await shutdownTelemetry();
  process.exit(0);
});
