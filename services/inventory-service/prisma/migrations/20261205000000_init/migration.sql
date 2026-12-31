CREATE TABLE "inventory" ("product_id" UUID NOT NULL, "available_quantity" INTEGER NOT NULL, "reserved_quantity" INTEGER NOT NULL DEFAULT 0, CONSTRAINT "inventory_pkey" PRIMARY KEY ("product_id"));
CREATE TABLE "reservations" ("id" UUID NOT NULL, "order_id" UUID NOT NULL, "product_id" UUID NOT NULL, "quantity" INTEGER NOT NULL, "status" TEXT NOT NULL, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "reservations_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "reservations_order_id_product_id_key" ON "reservations"("order_id","product_id");
CREATE TABLE "processed_events" ("event_id" UUID NOT NULL, "processed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "processed_events_pkey" PRIMARY KEY ("event_id"));

