const { shutdownTelemetry } = require('./telemetry');
const http = require('http');
const { Server } = require('socket.io');
const Redis = require('ioredis');
const jwt = require('jsonwebtoken');
const { logger, createApp, jwtSecret } = require('./common');
const app = createApp();
const server = http.createServer(app);
const allowedOrigins = (process.env.CORS_ORIGIN || 'http://localhost:5173').split(',');
const io = new Server(server, {
  cors: { origin: allowedOrigins, methods: ['GET', 'POST'], credentials: true },
  maxHttpBufferSize: 64 * 1024,
  perMessageDeflate: false,
});
const connectionsByIp = new Map();
const MAX_SOCKETS_PER_IP = Number(process.env.MAX_SOCKETS_PER_IP || 20);
const sub = new Redis(process.env.REDIS_URL || 'redis://redis:6379');
io.use((socket, next) => {
  try {
    const ip = socket.handshake.address || 'unknown';
    if ((connectionsByIp.get(ip) || 0) >= MAX_SOCKETS_PER_IP)
      return next(new Error('rate_limited'));
    socket.data.clientIp = ip;
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('unauthorized'));
    const claims = jwt.verify(token, jwtSecret(), {
      algorithms: ['HS256'],
      issuer: process.env.JWT_ISSUER || 'ecommerce-platform',
      audience: process.env.JWT_AUDIENCE || 'ecommerce-api',
    });
    if (!claims.sub || !['customer', 'admin'].includes(claims.role))
      return next(new Error('unauthorized'));
    socket.data.user = claims;
    next();
  } catch {
    next(new Error('unauthorized'));
  }
});
io.on('connection', (socket) => {
  const userId = socket.data.user.sub;
  const ip = socket.data.clientIp;
  connectionsByIp.set(ip, (connectionsByIp.get(ip) || 0) + 1);
  socket.on('disconnect', () => {
    const n = (connectionsByIp.get(ip) || 1) - 1;
    if (n <= 0) connectionsByIp.delete(ip);
    else connectionsByIp.set(ip, n);
  });
  socket.join(`user:${userId}`);
  socket.emit('socket:ready', { userId });
});
sub.subscribe('order-updates');
sub.on('message', (_channel, message) => {
  try {
    const evt = JSON.parse(message);
    const customerId = evt.data?.customerId || evt.customerId;
    if (!customerId) return;
    io.to(`user:${customerId}`).emit('order:updated', evt);
  } catch (err) {
    logger.warn({ err }, 'invalid redis event');
  }
});
server.listen(3000, () => logger.info('realtime-service listening on 3000'));
async function shutdown() {
  await new Promise((resolve) => io.close(resolve));
  await sub.quit();
  await shutdownTelemetry();
}
process.on('SIGTERM', () => shutdown().finally(() => process.exit(0)));
