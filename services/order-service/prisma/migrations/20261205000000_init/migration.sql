CREATE TYPE "OrderStatus" AS ENUM ('PENDING','PAYMENT_AUTHORIZED','INVENTORY_RESERVED','PAYMENT_CAPTURED','CONFIRMED','FAILED','CANCELLED');
CREATE TABLE "orders" ("id" UUID NOT NULL, "customer_id" TEXT NOT NULL, "total_amount" DECIMAL(12,2) NOT NULL, "currency" TEXT NOT NULL DEFAULT 'USD', "status" "OrderStatus" NOT NULL DEFAULT 'PENDING', "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL, CONSTRAINT "orders_pkey" PRIMARY KEY ("id"));
CREATE TABLE "order_items" ("id" UUID NOT NULL, "order_id" UUID NOT NULL, "product_id" UUID NOT NULL, "quantity" INTEGER NOT NULL, "unit_price" DECIMAL(12,2) NOT NULL, CONSTRAINT "order_items_pkey" PRIMARY KEY ("id"));
CREATE TABLE "outbox_events" ("id" UUID NOT NULL, "aggregate_id" UUID NOT NULL, "event_type" TEXT NOT NULL, "payload" JSONB NOT NULL, "attempts" INTEGER NOT NULL DEFAULT 0, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "published_at" TIMESTAMP(3), CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id"));
CREATE TABLE "processed_events" ("event_id" UUID NOT NULL, "processed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "processed_events_pkey" PRIMARY KEY ("event_id"));
CREATE TABLE "idempotency_keys" ("key" TEXT NOT NULL, "order_id" UUID NOT NULL, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("key"));
CREATE INDEX "orders_customer_id_idx" ON "orders"("customer_id");
CREATE INDEX "orders_status_idx" ON "orders"("status");
CREATE INDEX "order_items_order_id_idx" ON "order_items"("order_id");
CREATE INDEX "outbox_events_published_at_created_at_idx" ON "outbox_events"("published_at","created_at");
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

