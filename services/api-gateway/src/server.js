const { shutdownTelemetry } = require('./telemetry');
const { createProxyMiddleware, fixRequestBody } = require('http-proxy-middleware');
const { createApp, logger, authenticate, apiLimiter } = require('./common');
const app = createApp();
app.set('trust proxy', 1);
app.use(apiLimiter);
app.use('/api', authenticate);
app.use(
  createProxyMiddleware({
    pathFilter: '/api/products',
    target: process.env.PRODUCT_URL || 'http://product-service:3000',
    changeOrigin: true,
    pathRewrite: { '^/api/products': '/products' },
    on: {
      proxyReq(proxyReq, req) {
        proxyReq.setHeader('x-request-id', req.requestId);
        fixRequestBody(proxyReq, req);
      },
    },
  }),
);
app.use(
  createProxyMiddleware({
    pathFilter: '/api/orders',
    target: process.env.ORDER_URL || 'http://order-service:3000',
    changeOrigin: true,
    pathRewrite: { '^/api/orders': '/orders' },
    on: {
      proxyReq(proxyReq, req) {
        proxyReq.setHeader('x-request-id', req.requestId);
        fixRequestBody(proxyReq, req);
      },
    },
  }),
);
app.use((err, _req, res, _next) => {
  logger.error({ err }, 'gateway error');
  res.status(502).json({ error: 'Upstream unavailable' });
});
const server = app.listen(3000, () => logger.info('api-gateway listening on 3000'));
process.on('SIGTERM', () =>
  server.close(async () => {
    await shutdownTelemetry();
    process.exit(0);
  }),
);
