# E-commerce Microservices + Production Observability

A Docker Compose learning/reference project using Node.js, Express, Prisma Migrate, PostgreSQL, Redis, RabbitMQ, Socket.IO, Pino, Prometheus, Grafana, Loki, Grafana Alloy, OpenTelemetry, Jaeger, Nginx, and GitHub Actions.

## Architecture

- Nginx is the production-facing reverse proxy and serves the React/Vite build.
- API Gateway routes `/api/products` and `/api/orders` to Product and Order services.
- Order Service writes orders and outbox events in one Prisma transaction.
- An outbox relay publishes events to RabbitMQ with publisher confirms.
- Payment and Inventory consumers are idempotent using a `processed_events` table.
- The demo saga authorizes payment, reserves inventory, captures payment, and confirms the order. Inventory/capture failures trigger compensating actions.
- Redis caches products and receives order-status events from the Order Service outbox relay for realtime fan-out.
- Realtime Service broadcasts updates to Socket.IO rooms.
- Pino writes structured JSON to stdout; Alloy tails Docker logs and sends them to Loki.
- Prometheus scrapes service metrics; Grafana provides dashboards; OTel Collector exports traces to Jaeger.

> This is a hardened learning/reference implementation, not a certified payment platform or turnkey production deployment. Local development explicitly uses a mock payment adapter; production requires Stripe credentials, a hosted card-entry flow, webhook verification, and a security/PCI scope review. See the hardening addendum below.

## Requirements

- Docker Desktop / Docker Engine with Compose v2
- Node.js 22+ only if running services outside Docker

## Start (local development)

```bash
./scripts/setup-local.sh
# Local-only mock provider is enabled by the development override.
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build -d
docker compose -f docker-compose.yml -f docker-compose.dev.yml ps
```

Open:

- Store: http://localhost:5173
- Grafana: http://localhost:3000 (credentials are in `.env`)
- Prometheus: http://localhost:9090
- Jaeger: http://localhost:16686
- RabbitMQ UI: http://localhost:15672 (credentials are in `.env`)
- Realtime Socket.IO: proxied through Vite at `/socket.io/` (the optional local port is `3007`)

Create a one-hour local JWT and paste it into the Store's Session field:

```bash
node scripts/create-dev-token.js demo-user customer
```

The initial product is seeded by Product Service on startup. API requests require `Authorization: Bearer <token>`. The API Gateway returns HTTP 202 for order creation because order processing is asynchronous. In Stripe mode, supply a PaymentMethod ID created by Stripe Elements; never send raw card details to this API.

Example API calls:

```bash
TOKEN="$(node scripts/create-dev-token.js demo-user customer)"
curl -H "Authorization: Bearer $TOKEN" http://localhost:5173/api/products
curl -X POST http://localhost:5173/api/orders \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: demo-order-0001' \
  -d '{"items":[{"productId":"11111111-1111-4111-8111-111111111111","quantity":1}],"currency":"USD"}'
curl -H "Authorization: Bearer $TOKEN" http://localhost:5173/api/orders
```

## Database and Prisma migrations

Each service owns a separate PostgreSQL database and its own Prisma schema/migrations:

- `products_db`
- `orders_db`
- `payments_db`
- `inventory_db`

Compose waits for PostgreSQL health, then runs each `prisma migrate deploy` one-shot container. Application containers wait for their migration container to complete successfully.

To create a new migration during development (run from a service directory):

```bash
npx prisma migrate dev --name add_some_field
```

Commit both `schema.prisma` and the generated `prisma/migrations` directory. Compose/production uses:

```bash
npx prisma migrate deploy
```

Do not use `prisma db push` for this project.

## Useful commands

```bash
docker compose logs -f order-service
docker compose logs -f payment-service
docker compose down
docker compose down -v   # DELETES local database/queue state
```

## Observability

- Metrics: `http_requests_total`, `http_request_duration_seconds`, `auth_failures_total`, and default Node.js process/runtime metrics.
- Prometheus scrapes each Node service on its internal `/metrics` endpoint.
- Logs: Pino JSON -> Docker stdout -> Alloy -> Loki.
- Traces: OpenTelemetry SDK -> OTLP HTTP -> Collector -> Jaeger.
- Trace IDs are included in Pino log bodies, not Loki labels. Loki labels are low-cardinality (`service_name`, `container`).

Example Loki query:

```logql
{service_name="order-service"} | json
```

Example PromQL:

```promql
sum(rate(http_requests_total[5m])) by (service)
```

## CI/CD

GitHub Actions validates dependencies and Prisma schemas, audits dependencies, validates Compose, builds images, and scans the repository. Production deployment is **manual** (`workflow_dispatch`) and restricted to the `main` branch through a protected GitHub Environment named `production`. Configure required reviewers and set `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY`, and `DEPLOY_PATH` as environment secrets. The target server must already have a production `.env`, managed secret files, Docker Engine/Compose, and a tested restore/rollback process. The workflow tags images with the deployed commit SHA, backs up databases, applies migrations, deploys those exact locally built tags, and waits for an HTTP health check; it does not provide automatic rollback.

## Production Nginx

Nginx serves the compiled frontend and proxies `/api/` to the API Gateway. It also forwards WebSocket upgrades to the Realtime Service at `/socket.io/`. The included Nginx configuration listens on plain HTTP for local use. Terminate TLS at a trusted ingress/load balancer or add and test an HTTPS server block before any public deployment; do not expose this HTTP-only sample directly to the internet.

## Remaining production work

1. Integrate OIDC/JWKS identity, service-to-service workload identity/mTLS, and per-service RabbitMQ/Redis credentials.
2. Complete Stripe Elements/Checkout integration, signed webhooks, provider reconciliation, refunds/disputes, and PCI scope review.
3. Add saga operator tooling, payment-provider reconciliation, DLQ replay/alerting, and automated recovery tests.
4. Add HA Postgres/RabbitMQ/Redis, PITR/WAL archiving, encrypted off-host backups, and tested disaster recovery.
5. Add TLS at a trusted ingress, strict CSP, CSRF protections if cookie auth is introduced, schema validation, SAST/SBOM/image signing, and penetration testing.
6. Add resource requests/limits, readiness/liveness probes, canary/blue-green rollout, automatic rollback, and protected immutable image promotion.

The current Compose stack is a single-host learning topology. Its outbox relay is designed for one replica per service; do not horizontally scale relays without row leasing/`SKIP LOCKED` claims. The included JWT uses one shared HS256 secret for the demo; production should use an identity provider and key rotation. See the hardening addendum for detailed caveats.

## Docker image and build optimizations

This archive uses service-specific dependency manifests and Docker build targets:

- Prisma API services (`product`, `order`, `payment`, `inventory`) build a `runtime` target containing production dependencies and the generated Prisma Client only.
- Their separate `migration` target contains Prisma CLI plus the schema/migrations, rather than the API's full runtime dependency tree.
- `notification`, `realtime`, and `api-gateway` install only their runtime dependencies.
- Frontend assets are built in a Node stage and served by the small Nginx runtime image.
- `.dockerignore` files exclude local `node_modules`, Git metadata, environment files, build output, and macOS metadata from Docker build contexts.

### Build and run

```bash
# Build all images using the configured runtime/migration targets
docker compose build

# Start the complete stack
docker compose up -d

# Inspect image sizes and build cache
docker image ls
docker system df -v
```

The first build still downloads base images and dependencies. Subsequent builds should reuse cached layers when package manifests and Dockerfiles have not changed.

### Dependency lockfiles

The original archive did not contain npm lockfiles. For reproducible builds, generate and commit one lockfile per service and frontend directory:

```bash
for dir in services/*-service frontend/ecommerce-ui; do
  (cd "$dir" && npm install --package-lock-only --ignore-scripts --no-audit --no-fund)
done
```

The Dockerfiles and CI workflow automatically use `npm ci` once a lockfile exists, and fall back to `npm install` for this archive until lockfiles are generated. Commit the generated lockfiles for reproducible builds.

### Clean unused build cache

```bash
docker builder prune -a
```

This removes unused build cache and can make the next build slower. It does not remove named database volumes. Avoid `docker compose down -v` unless you intentionally want to delete persisted database data.

### Security

Run `./scripts/setup-local.sh` to generate local credentials and secret files. Never commit `.env`, files under `secrets/`, production secrets, or `.git` metadata into a project archive.

## Development with hot reload (no rebuild for source edits)

The default `docker-compose.yml` is the production-style setup: compiled frontend served by Nginx and Node.js processes started normally. For local development, use the additional `docker-compose.dev.yml` override.

Start the development stack:

```bash
./scripts/setup-local.sh
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build -d
```

Open:

- Frontend with Vite HMR: http://localhost:5173
- Grafana: http://localhost:3000
- Prometheus: http://localhost:9090
- Jaeger: http://localhost:16686
- RabbitMQ UI: http://localhost:15672
- Realtime Socket.IO: http://localhost:3007

### What reloads automatically?

- React/Vite frontend: Hot Module Replacement (HMR); most component and CSS edits appear in the browser immediately.
- Product, Order, Payment, Inventory, Notification and Realtime services: Node.js `--watch` restarts the affected service when its mounted JavaScript source changes.
- API Gateway: Node.js `--watch` restarts it when its mounted JavaScript source changes.
- PostgreSQL, Redis, RabbitMQ and observability containers: no rebuild is needed for ordinary application source edits.

The development override bind-mounts each source directory into its container and keeps `node_modules` in a separate named volume. This prevents the host's `node_modules` from replacing the Linux container dependencies.

### When is a rebuild or extra command still required?

A source-code edit (`.js`, `.jsx`, `.css`) does not require `docker compose build`. The relevant Node service restarts automatically; Vite updates the frontend.

You must rebuild/reinstall dependencies if you change a service's `package.json` or lockfile:

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml build product-service
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d product-service
```

Replace `product-service` with the service you changed. For frontend dependency changes, rebuild the frontend target and recreate the frontend container.

Prisma schema and migration changes are different from ordinary source edits. Create and commit a migration using Prisma's development workflow, then apply it to the relevant database. A changed Prisma schema may also require regenerating Prisma Client and recreating the relevant service image so the generated client matches the schema. Do not assume `node --watch` updates generated Prisma Client.

### Stop the development stack

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml down
```

Do not add `-v` unless you intentionally want to delete the named database, queue, and observability volumes.

### Return to production-style mode

Stop the development stack, then run:

```bash
docker compose up --build -d
```

The development overlay is explicit; it does not change the default production-style Compose behavior.

---

# Security and production-hardening addendum (December 2026)

This repository is a production-oriented **reference implementation**, not a certified payment platform or a turnkey production deployment. Validate it in a staging environment, run threat modelling and load/failure tests, and obtain a security review before handling real customer data or money.

## What changed

- **Realtime events:** the Order Service outbox relay publishes `order.*` status events to RabbitMQ and Redis `order-updates`. Realtime Service subscribes to Redis and emits only to the room matching the event's `customerId`. Redis is a best-effort fan-out channel; clients should refetch order state through the authenticated REST API after reconnecting because Pub/Sub does not replay messages missed while offline. The durable source remains the order database/outbox.
- **Metrics:** Prometheus scrapes API Gateway, Product, Order, Payment, Inventory, Notification and Realtime services. API Gateway now initializes the same OpenTelemetry SDK and common Pino/prom-client middleware.
- **Authentication/authorization:** API routes require a signed HS256 JWT with issuer `ecommerce-platform`, audience `ecommerce-api`, `sub` as the customer ID and a `role` claim (`customer` or `admin`). Order queries enforce ownership; admins can query across customers. Socket.IO verifies the same JWT and ignores client-supplied user IDs. Example token creation: `node scripts/create-dev-token.js demo-user customer`.
- **Rate limits/security headers:** Express rate limits and basic HTTP security headers are enabled. Nginx adds an edge rate limit. Tune limits against real traffic and use a shared Redis-backed limiter when running multiple gateway replicas.
- **Messaging:** consumers use bounded 5s/30s/120s retry queues, then a DLQ. They acknowledge only after successful handling or after the retry/DLQ copy has been confirmed. Duplicate delivery is expected; handlers must remain idempotent. Inspect and replay DLQ messages only after fixing the cause.
- **Payments:** payment processing uses a provider adapter. Stripe PaymentIntents support manual capture and idempotency keys. `PAYMENT_PROVIDER=mock` is allowed only outside production as a deliberately selected development adapter. Stripe requires a real test/live secret and a client-collected PaymentMethod ID; do not collect or store PAN/CVV in this application. Use Stripe Elements/Checkout or a PCI-compliant hosted flow. Webhook signature verification and reconciliation against provider-side events are mandatory before production.
- **Saga reconciliation:** a periodic Order Service scan detects long-running `PENDING`, `PAYMENT_AUTHORIZED`, and `INVENTORY_RESERVED` orders and emits compensation requests. This is a safety net, not a substitute for a durable saga state machine, lease/locking, operator tooling, and provider reconciliation.
- **Secrets:** JWT and Stripe credentials are read from mounted secret files (`*_FILE`). Local placeholders are intentionally invalid. The setup script generates `secrets/jwt_secret.txt` using `openssl rand -hex 32`; add a Stripe test key to `secrets/stripe_secret_key.txt` when testing the Stripe adapter. These files are git-ignored. For production use Vault, cloud secret manager, or orchestrator-managed secrets with per-service access, rotation, audit, and no secret values in images, logs, CI output, or source control.
- **Backups:** `scripts/backup-postgres.sh` creates custom-format dumps for each service database; `scripts/restore-postgres.sh` restores one. Schedule backups, encrypt them, copy off-host, define RPO/RTO, enable point-in-time recovery/WAL archiving, and test restores. A backup that has not been restored in a drill is unproven.
- **Schema compatibility:** use expand → migrate → backfill → switch reads/writes → contract. Deploy backward-compatible additive changes first; never rename/drop a column in the same release that stops using it. Version event envelopes (`eventVersion`) and maintain tolerant readers; add fields optionally, do not change field meaning/type in place. Contract tests should validate producer/consumer compatibility. Prisma migrations run as a separate release step, not concurrently from every replica.
- **Deployment controls:** the workflow must use protected GitHub Environments, immutable image tags/digests, manual production approval, backups, staged migration, health checks, and a tested rollback plan. Keep production deploy credentials scoped and short-lived. Do not use `latest` as the release identifier.

## Run locally

1. Run `./scripts/setup-local.sh`; it creates random local credentials and secret files. Keep `.env` and `secrets/` private.
2. For local checkout without a Stripe account, set `PAYMENT_PROVIDER=mock` in `.env` (this is explicitly forbidden in production). For Stripe test mode, place `sk_test_...` in `secrets/stripe_secret_key.txt` and integrate Stripe Elements to obtain a PaymentMethod ID.
3. `docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build -d`.
4. Generate a local JWT: `node scripts/create-dev-token.js demo-user customer`. Use it as `Authorization: Bearer <token>` for API calls and as `auth: { token }` for Socket.IO. Paste the generated token into the Session field in the browser UI before protected API requests; do not hardcode a long-lived token into frontend source. The token expires after one hour.
5. In development, infrastructure ports are bound to loopback by the overlay. The base Compose file does not publish PostgreSQL, Redis, RabbitMQ, or the Realtime Service directly.

## Security review checklist before production

- [ ] Replace HS256 shared JWT secret with an identity provider / OIDC JWKS validation; enforce short expiry, issuer, audience, key rotation, scopes and MFA for admin users.
- [ ] Add service-to-service workload identity/mTLS; do not trust user-supplied forwarding headers. Restrict network policies and internal ports.
- [ ] Configure Stripe live credentials through a secret manager; implement signed webhook verification, provider event deduplication, payment reconciliation, refunds/disputes and PCI scope review. Never store card data.
- [ ] Add schema validation (e.g. Zod/Ajv), request size limits, CORS allowlists, CSRF protection if cookie auth is used, SSRF controls, dependency/SAST/container scanning, SBOM and image signing.
- [ ] Use TLS everywhere, secure cookies where applicable, HSTS at the edge, strict CSP, least-privilege DB roles, encrypted disks/backups, audit logs and retention policies.
- [ ] Protect `/metrics`, `/health` details, dashboards and RabbitMQ management with network policy/authentication. Do not expose metrics or management UIs publicly.
- [ ] Add distributed rate limiting, abuse controls, per-user quotas, idempotency-key ownership/TTL, and request validation.
- [ ] Add outbox relays and transactional outboxes to every service that publishes domain events; add inbox/deduplication tables and transactionally commit each consumer's business updates with its processed-event marker. Order, Payment and Inventory now persist outgoing events to their own outboxes and consumer deduplication markers in the same local database transaction as state changes. External payment-provider calls remain outside the DB transaction and rely on provider idempotency keys; test provider timeouts and ambiguous outcomes carefully.
- [ ] Add retry attempt observability, poison-message alerting, DLQ replay tooling, consumer lag alerts, broker quorum/replication, and graceful connection recovery tests.
- [ ] Add a durable saga state table with deadlines, expected steps, compensation status, idempotent compensation, operator intervention and reconciliation against payment provider/inventory state.
- [ ] Configure HA Postgres with PITR, HA RabbitMQ/Redis, object storage for backups, tested restore drills, capacity planning and disaster-recovery runbooks.
- [ ] Use canary/blue-green releases, migration gates, readiness/liveness probes, resource requests/limits, autoscaling, rollback on failed health checks, and protected manual approvals.

## Important implementation limits

The included payment adapter uses Stripe PaymentIntents but is not a complete checkout integration: a client-side Stripe Elements/Checkout flow must provide a PaymentMethod ID, and webhook signature handling plus provider reconciliation must be added before live payments. The saga timeout scanner is intentionally conservative starter logic; verify state transitions and compensation races under load. Retry queues and event consumers need integration tests against real RabbitMQ failures. The Compose secret-file mechanism is suitable for local development only; use a managed secret provider in production. This project does not claim compliance with PCI DSS, SOC 2, or any other standard.

### Existing Docker volumes and credential rotation

If you are upgrading an already-initialized PostgreSQL volume from the earlier archive, Docker's init scripts do **not** rerun. When an existing `.env` is detected, `setup-local.sh` preserves its existing admin password and fills missing per-service DB passwords with the previous archive's local defaults (`product_password`, `order_password`, `payment_password`, `inventory_password`) to avoid breaking that volume. This compatibility behavior is for local upgrades only; rotate those passwords deliberately with `ALTER ROLE`/`ALTER USER` before production. If you deleted the old `.env`, the setup script generates new random credentials, which will not match an old volume until you rotate the database roles. Never run `docker compose down -v` against data you need to keep. The additive Prisma migrations are in new migration directories so existing databases can apply them safely.

### Dependency reproducibility

The original starter did not include per-service `package-lock.json` files. Before a production release, run `npm install` in every `services/*` package and in `frontend/ecommerce-ui`, review the resolved versions, and commit each lockfile. The Dockerfiles then use `npm ci` for deterministic production installs. Until those lockfiles are committed, Docker builds use the fallback `npm install` path and are not fully reproducible.

The included outbox relay is designed for the single replica used by this Compose stack. Do not scale Order, Payment, or Inventory service replicas with independent relay loops until you add row leasing/`FOR UPDATE SKIP LOCKED` claims; consumers are idempotent, but multiple relays can still publish duplicate events.
