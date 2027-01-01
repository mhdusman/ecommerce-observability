const express = require('express');
const pino = require('pino');
const client = require('prom-client');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const { trace, context } = require('@opentelemetry/api');
const { randomUUID } = require('crypto');
const fs = require('fs');

function secret(name) {
  const file = process.env[`${name}_FILE`];
  if (file) return fs.readFileSync(file, 'utf8').trim();
  return process.env[name];
}
function jwtSecret() {
  const value = secret('JWT_SECRET');
  if (!value || value.length < 32 || value.startsWith('LOCAL_ONLY'))
    throw new Error(
      'JWT_SECRET must be supplied as a secret file and contain at least 32 characters',
    );
  return value;
}
const service = process.env.SERVICE_NAME || 'service';
const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  base: { service_name: service, environment: process.env.NODE_ENV || 'development' },
  redact: {
    paths: [
      'password',
      'token',
      'authorization',
      'headers.authorization',
      'payment.cardNumber',
      'paymentMethodId',
      'data.paymentMethodId',
      'stripeSecretKey',
    ],
    censor: '[REDACTED]',
  },
  mixin() {
    const span = trace.getSpan(context.active());
    const sc = span && span.spanContext();
    return sc ? { trace_id: sc.traceId, span_id: sc.spanId } : {};
  },
});
const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry, prefix: 'nodejs_' });
const requests = new client.Counter({
  name: 'http_requests_total',
  help: 'Total HTTP requests',
  labelNames: ['service', 'method', 'route', 'status_code'],
  registers: [registry],
});
const duration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request duration in seconds',
  labelNames: ['service', 'method', 'route', 'status_code'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
  registers: [registry],
});
const authFailures = new client.Counter({
  name: 'auth_failures_total',
  help: 'Authentication failures',
  labelNames: ['service', 'reason'],
  registers: [registry],
});
function authenticate(req, res, next) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    authFailures.inc({ service, reason: 'missing' });
    return res.status(401).json({ error: 'Bearer token required' });
  }
  try {
    const claims = jwt.verify(header.slice(7), jwtSecret(), {
      algorithms: ['HS256'],
      issuer: process.env.JWT_ISSUER || 'ecommerce-platform',
      audience: process.env.JWT_AUDIENCE || 'ecommerce-api',
    });
    if (!claims.sub || !claims.exp || !['customer', 'admin'].includes(claims.role))
      throw new Error('required claims missing');
    req.user = claims;
    next();
  } catch (err) {
    authFailures.inc({ service, reason: 'invalid' });
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}
function authorize(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role))
      return res.status(403).json({ error: 'Insufficient permissions' });
    next();
  };
}
const apiLimiter = rateLimit({
  windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 60000),
  limit: Number(process.env.RATE_LIMIT_MAX || 120),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many requests' },
});
function createApp() {
  jwtSecret(); // Fail fast rather than accepting requests with an unset/weak signing secret.
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: process.env.JSON_BODY_LIMIT || '256kb' }));
  app.use((req, res, next) => {
    req.requestId = /^[\w-]{1,100}$/.test(req.headers['x-request-id'] || '')
      ? req.headers['x-request-id']
      : randomUUID();
    res.setHeader('x-request-id', req.requestId);
    const end = duration.startTimer();
    res.on('finish', () => {
      const route = req.route?.path || req.path.replace(/[0-9a-f-]{20,}/gi, ':id');
      const labels = { service, method: req.method, route, status_code: String(res.statusCode) };
      requests.inc(labels);
      end(labels);
      logger.info(
        { request_id: req.requestId, method: req.method, route, status_code: res.statusCode },
        'http request',
      );
    });
    next();
  });
  app.get('/health', (_req, res) => res.json({ status: 'ok', service }));
  // Keep metrics internal: expose only on an internal network or behind an authenticated metrics proxy.
  app.get('/metrics', async (_req, res) => {
    if (
      process.env.METRICS_TOKEN &&
      _req.headers.authorization !== `Bearer ${process.env.METRICS_TOKEN}`
    )
      return res.sendStatus(404);
    res.set('Content-Type', registry.contentType);
    res.end(await registry.metrics());
  });
  return app;
}
module.exports = {
  createApp,
  logger,
  registry,
  client,
  authenticate,
  authorize,
  apiLimiter,
  jwtSecret,
  secret,
};
