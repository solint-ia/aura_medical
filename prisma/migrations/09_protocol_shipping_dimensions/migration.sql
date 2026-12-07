-- Medidas da caixa do kit para o frete dos protocolos (mesmo formato dos produtos).
ALTER TABLE "catalog_protocols"
  ADD COLUMN "weight_grams" INTEGER,
  ADD COLUMN "length_cm" DECIMAL(6,1),
  ADD COLUMN "width_cm" DECIMAL(6,1),
  ADD COLUMN "height_cm" DECIMAL(6,1);
