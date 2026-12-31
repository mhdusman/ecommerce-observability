require("./telemetry");
const { createApp, logger, authenticate, authorize, apiLimiter } = require("./common");
const prisma = require("./db");
const Redis = require("ioredis");
const { randomUUID } = require("crypto");
const app = createApp();
app.use(apiLimiter);
app.use('/products', authenticate, authorize('customer','admin'));
app.use('/internal/products', authenticate, authorize('admin'));
const redis = new Redis(process.env.REDIS_URL || "redis://redis:6379", {
  lazyConnect: true,
  maxRetriesPerRequest: 1,
});
redis
  .connect()
  .catch((err) => logger.warn({ err }, "Redis unavailable; cache disabled"));

const seedId = "11111111-1111-4111-8111-111111111111";
async function seed() {
  await prisma.product.upsert({
    where: { id: seedId },
    update: {},
    create: {
      id: seedId,
      name: "Demo mechanical keyboard",
      description: "Seed product for checkout",
      sku: "KB-DEMO-001",
      price: "79.99",
    },
  });
  // Inventory service owns inventory; seed it through its own startup path.
}
app.get("/products", async (_req, res, next) => {
  try {
    const cached = await redis.get("products:all").catch(() => null);
    if (cached) return res.json(JSON.parse(cached));
    const products = await prisma.product.findMany({
      orderBy: { name: "asc" },
    });
    await redis
      .set("products:all", JSON.stringify(products), "EX", 60)
      .catch(() => {});
    res.json(products);
  } catch (e) {
    next(e);
  }
});
app.get("/products/:id", async (req, res, next) => {
  try {
    const product = await prisma.product.findUnique({
      where: { id: req.params.id },
    });
    if (!product) return res.status(404).json({ error: "Product not found" });
    res.json(product);
  } catch (e) {
    next(e);
  }
});
app.post("/internal/products", async (req, res, next) => {
  try {
    const product = await prisma.product.create({ data: req.body });
    await redis.del("products:all").catch(() => {});
    res.status(201).json(product);
  } catch (e) {
    next(e);
  }
});
app.use((err, _req, res, _next) => {
  logger.error({ err }, "request failed");
  res.status(500).json({ error: "Internal server error" });
});
let httpServer;
seed()
  .then(() =>
    httpServer = app.listen(3000, () => logger.info("product-service listening on 3000")),
  )
  .catch((err) => {
    logger.error({ err }, "startup failed");
    process.exit(1);
  });

process.on('SIGTERM', async () => { if (httpServer) await new Promise(resolve => httpServer.close(resolve)); await redis.quit().catch(() => {}); await prisma.$disconnect(); await shutdownTelemetry(); process.exit(0); });
