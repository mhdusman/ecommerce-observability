require('./telemetry');
const http = require('http');
const { Server } = require('socket.io');
const Redis = require('ioredis');
const { logger } = require('./common');
const server = http.createServer();
const io = new Server(server, { cors: { origin: process.env.CORS_ORIGIN || '*' } });
const sub = new Redis(process.env.REDIS_URL || 'redis://redis:6379');
io.on('connection', socket => {
  // Demo identity only. Replace with verified JWT/session identity in production.
  const userId = socket.handshake.auth?.userId || 'demo-user';
  socket.join(`user:${userId}`);
  socket.emit('socket:ready', { userId });
});
sub.subscribe('order-updates');
sub.on('message', (_channel, message) => {
  try {
    const evt = JSON.parse(message);
    io.to(`user:${evt.customerId || 'demo-user'}`).emit('order:updated', evt);
  } catch (err) { logger.warn({ err }, 'invalid redis event'); }
});
server.listen(3000, () => logger.info('realtime-service listening on 3000'));
