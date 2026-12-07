-- Código do serviço de frete escolhido no checkout.
ALTER TABLE "orders" ADD COLUMN "shipping_service_code" VARCHAR(30);

-- Envios da Frenet (etiquetas) gerados pelo admin.
CREATE TABLE "shipping_labels" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "order_id" UUID NOT NULL,
  "attempt" INTEGER NOT NULL DEFAULT 1,
  "frenet_order_id" VARCHAR(40) NOT NULL,
  "shipment_id" VARCHAR(30),
  "status" INTEGER NOT NULL DEFAULT 0,
  "service_code" VARCHAR(30) NOT NULL,
  "service_name" VARCHAR(80) NOT NULL,
  "carrier_code" VARCHAR(10) NOT NULL,
  "price" DECIMAL(10,2),
  "delivery_time" INTEGER,
  "weight_grams" INTEGER NOT NULL,
  "length_cm" DECIMAL(6,1) NOT NULL,
  "width_cm" DECIMAL(6,1) NOT NULL,
  "height_cm" DECIMAL(6,1) NOT NULL,
  "tracking_code" VARCHAR(60),
  "tracking_url" VARCHAR(500),
  "posted_at" TIMESTAMPTZ,
  "last_error" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "shipping_labels_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "shipping_labels_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "shipping_labels_frenet_order_id_key" ON "shipping_labels"("frenet_order_id");
CREATE UNIQUE INDEX "shipping_labels_shipment_id_key" ON "shipping_labels"("shipment_id");
CREATE INDEX "shipping_labels_order_id_idx" ON "shipping_labels"("order_id");
-- Trava contra cliques duplicados: no máximo um envio ativo (não cancelado nem excluído) por pedido.
CREATE UNIQUE INDEX "shipping_labels_one_active_per_order" ON "shipping_labels"("order_id") WHERE "status" NOT IN (7, 9);
