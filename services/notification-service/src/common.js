const express = require("express");
const pino = require("pino");
const client = require("prom-client");
const { trace, context } = require("@opentelemetry/api");
const { randomUUID } = require("crypto");

const service = process.env.SERVICE_NAME || "service";
const logger = pino({
  level: process.env.LOG_LEVEL || "info",
  base: {
    service_name: service,
    environment: process.env.NODE_ENV || "development",
  },
  redact: {
    paths: ["password", "token", "authorization", "payment.cardNumber"],
    censor: "[REDACTED]",
  },
  mixin() {
    const span = trace.getSpan(context.active());
    const sc = span && span.spanContext();
    return sc ? { trace_id: sc.traceId, span_id: sc.spanId } : {};
  },
});

const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry, prefix: "nodejs_" });
const requests = new client.Counter({
  name: "http_requests_total",
  help: "Total HTTP requests",
  labelNames: ["service", "method", "route", "status_code"],
  registers: [registry],
});
const duration = new client.Histogram({
  name: "http_request_duration_seconds",
  help: "HTTP request duration in seconds",
  labelNames: ["service", "method", "route", "status_code"],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
  registers: [registry],
});

function createApp() {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.requestId = req.headers["x-request-id"] || randomUUID();
    res.setHeader("x-request-id", req.requestId);
    const end = duration.startTimer();
    res.on("finish", () => {
      const route =
        req.route?.path || req.path.replace(/[0-9a-f-]{20,}/gi, ":id");
      const labels = {
        service,
        method: req.method,
        route,
        status_code: String(res.statusCode),
      };
      requests.inc(labels);
      end(labels);
      logger.info(
        {
          request_id: req.requestId,
          method: req.method,
          route,
          status_code: res.statusCode,
        },
        "http request",
      );
    });
    next();
  });
  app.get("/health", (_req, res) => res.json({ status: "ok", service }));
  app.get("/metrics", async (_req, res) => {
    res.set("Content-Type", registry.contentType);
    res.end(await registry.metrics());
  });
  return app;
}

module.exports = { createApp, logger, registry, client };
