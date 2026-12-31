CREATE TABLE "products" ("id" UUID NOT NULL, "name" TEXT NOT NULL, "description" TEXT, "sku" TEXT NOT NULL, "price" DECIMAL(12,2) NOT NULL, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL, CONSTRAINT "products_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "products_sku_key" ON "products"("sku");
