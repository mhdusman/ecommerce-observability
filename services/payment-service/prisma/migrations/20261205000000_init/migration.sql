CREATE TYPE "PaymentStatus" AS ENUM ('AUTHORIZED','CAPTURED','VOIDED','FAILED');
CREATE TABLE "payments" ("id" UUID NOT NULL, "order_id" UUID NOT NULL, "amount" DECIMAL(12,2) NOT NULL, "status" "PaymentStatus" NOT NULL DEFAULT 'FAILED', "provider_reference" TEXT, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL, CONSTRAINT "payments_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "payments_order_id_key" ON "payments"("order_id");
CREATE TABLE "processed_events" ("event_id" UUID NOT NULL, "processed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "processed_events_pkey" PRIMARY KEY ("event_id"));

