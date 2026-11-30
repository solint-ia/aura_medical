-- Destaques da home passam a aceitar protocolos, na mesma ordem dos produtos.
ALTER TABLE "catalog_protocols"
  ADD COLUMN "featured" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "featured_order" INTEGER;

CREATE INDEX "catalog_protocols_featured_featured_order_idx" ON "catalog_protocols"("featured", "featured_order");

-- Ampolas que só podem ser compradas avulsas junto de um protocolo que as
-- contenha, ou por quem já comprou esse protocolo antes.
ALTER TABLE "catalog_products"
  ADD COLUMN "requires_protocol" BOOLEAN NOT NULL DEFAULT false;
