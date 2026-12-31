const express = require("express");
const { createProxyMiddleware } = require("http-proxy-middleware");
const pino = require("pino");
const logger = pino({ base: { service_name: "api-gateway" } });
const app = express();

app.get("/health", (_req, res) =>
  res.json({ status: "ok", service: "api-gateway" }),
);

app.use(
  createProxyMiddleware({
    pathFilter: "/api/products",
    target: process.env.PRODUCT_URL || "http://product-service:3000",
    changeOrigin: true,
    pathRewrite: { "^/api/products": "/products" },
  }),
);

app.use(
  createProxyMiddleware({
    pathFilter: "/api/orders",
    target: process.env.ORDER_URL || "http://order-service:3000",
    changeOrigin: true,
    pathRewrite: { "^/api/orders": "/orders" },
  }),
);

app.use((err, _req, res, _next) => {
  logger.error({ err }, "gateway error");
  res.status(502).json({ error: "Upstream unavailable" });
});
app.listen(3000, () => logger.info("api-gateway listening on 3000"));
