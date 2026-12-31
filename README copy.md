
# E-commerce Microservices + Production Observability

A Docker Compose learning/reference project using Node.js, Express, Prisma Migrate, PostgreSQL, Redis, RabbitMQ, Socket.IO, Pino, Prometheus, Grafana, Loki, Grafana Alloy, OpenTelemetry, Jaeger, Nginx, and GitHub Actions.

## Architecture

- Nginx is the production-facing reverse proxy and serves the React/Vite build.
- API Gateway routes `/api/products` and `/api/orders` to Product and Order services.
- Order Service writes orders and outbox events in one Prisma transaction.
- An outbox relay publishes events to RabbitMQ with publisher confirms.
- Payment and Inventory consumers are idempotent using a `processed_events` table.
- The demo saga authorizes payment, reserves inventory, captures payment, and confirms the order. Inventory/capture failures trigger compensating actions.
- Redis caches products and distributes realtime order updates.
- Realtime Service broadcasts updates to Socket.IO rooms.
- Pino writes structured JSON to stdout; Alloy tails Docker logs and sends them to Loki.
- Prometheus scrapes service metrics; Grafana provides dashboards; OTel Collector exports traces to Jaeger.

> This is a runnable learning starter, not a payment-ready production commerce platform. Payment is mocked. Before real use, add authentication/authorization, secrets management, robust saga recovery/reconciliation, rate limits, security review, backups, schema compatibility strategy, and production deployment controls.

## Requirements

- Docker Desktop / Docker Engine with Compose v2
- Node.js 22+ only if running services outside Docker

## Start

```bash
cp .env.example .env
docker compose up --build -d
docker compose ps
```

Open:
- Store: http://localhost
- Grafana: http://localhost:3000 (admin / admin)
- Prometheus: http://localhost:9090
- Jaeger: http://localhost:16686
- RabbitMQ UI: http://localhost:15672 (guest / guest)
- Loki: http://localhost:3100 (API)
- Socket.IO: http://localhost:3007

Try:
```bash
curl http://localhost/api/products
curl -X POST http://localhost/api/orders \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: demo-order-001' \
  -d '{"customerId":"demo-user","items":[{"productId":"11111111-1111-4111-8111-111111111111","quantity":1}],"currency":"USD"}'
```

Then query:
```bash
curl http://localhost/api/orders
curl http://localhost/api/orders/ORDER_ID
```

The initial product is seeded by the Product Service on startup. The API Gateway returns HTTP 202 for order creation because order processing is asynchronous.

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

- Metrics: `http_requests_total`, `http_request_duration_seconds`, `orders_created_total`, and `rabbitmq_messages_processed_total`.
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

GitHub Actions workflow at `.github/workflows/ci-cd.yml` runs install, Prisma schema validation, tests, and Docker image builds on pushes and pull requests. On pushes to `main`, it can deploy over SSH if repository secrets are configured:
- `DEPLOY_HOST`
- `DEPLOY_USER`
- `DEPLOY_SSH_KEY`
- `DEPLOY_PATH`

The target server must have Docker Engine and Compose installed, the repository checked out at `DEPLOY_PATH`, and a production `.env` file already provisioned there. The workflow does not copy secrets to the server.

## Production Nginx

Nginx serves the compiled frontend and proxies `/api/` to the API Gateway. It also forwards WebSocket upgrades to the Realtime Service at `/socket.io/`. TLS termination is expected at Nginx or an upstream load balancer; mount your certificates and enable the sample HTTPS server block in `nginx/nginx.conf` before public deployment.

## Important limitations to address before production

1. Replace demo customer identity with real authentication and authorization.
2. Replace mocked payment provider with a PCI-compliant provider integration and provider-side idempotency.
3. Implement a durable saga state machine with timeout handling, reconciliation, and operational replay tooling.
4. Add bounded retries/backoff and dedicated retry/DLQ policies for every consumer. The demo uses RabbitMQ dead-letter queues but intentionally keeps retry policy simple.
5. Configure TLS, non-default credentials, secret storage, firewalling, and restricted admin/metrics endpoints.
6. Add graceful shutdown, readiness/liveness probes, resource limits, log/trace retention, backups, and alerting.
7. Do not expose Grafana, Prometheus, RabbitMQ management, Jaeger, or Loki publicly without access controls.


## Known starter-code simplifications

The sample demonstrates the major moving parts, but its saga consumers are intentionally compact. For business-critical reliability, move every consumer's processed-event record, business mutation, and outgoing event into a single local transaction using an inbox/outbox pattern. The current demo's consumer handlers publish some follow-up events after committing their business transaction, so a process crash in that narrow interval can require reconciliation. The sample also needs stronger concurrent idempotency handling around HTTP order creation, explicit RabbitMQ retry queues with delayed backoff, and complete Redis Pub/Sub publication from order status changes before it should be treated as production software.
