ALTER TABLE "EtfProduct"
  ADD COLUMN "startingPriceUsd" DECIMAL(24,8) NOT NULL DEFAULT 100,
  ADD COLUMN "currentPriceUsd" DECIMAL(24,8) NOT NULL DEFAULT 100,
  ADD COLUMN "dailyPriceGrowthPercent" DECIMAL(12,8) NOT NULL DEFAULT 0,
  ADD COLUMN "nextPriceAt" TIMESTAMP(3);

UPDATE "EtfProduct"
SET
  "dailyPriceGrowthPercent" = "dailyRatePercent",
  "nextPriceAt" = CURRENT_TIMESTAMP + INTERVAL '1 day';

ALTER TABLE "EtfProduct"
  ALTER COLUMN "nextPriceAt" SET NOT NULL;

CREATE TABLE "EtfPriceSnapshot" (
  "id" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "priceUsd" DECIMAL(24,8) NOT NULL,
  "dailyGrowthPercent" DECIMAL(12,8) NOT NULL,
  "effectiveAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EtfPriceSnapshot_pkey" PRIMARY KEY ("id")
);

INSERT INTO "EtfPriceSnapshot" (
  "id",
  "productId",
  "priceUsd",
  "dailyGrowthPercent",
  "effectiveAt"
)
SELECT
  'etf-price-initial-' || md5(product."id"),
  product."id",
  product."currentPriceUsd",
  0,
  CURRENT_TIMESTAMP
FROM "EtfProduct" product;

CREATE UNIQUE INDEX "EtfPriceSnapshot_productId_effectiveAt_key"
  ON "EtfPriceSnapshot"("productId", "effectiveAt");
CREATE INDEX "EtfPriceSnapshot_productId_effectiveAt_idx"
  ON "EtfPriceSnapshot"("productId", "effectiveAt");

ALTER TABLE "EtfPriceSnapshot"
  ADD CONSTRAINT "EtfPriceSnapshot_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "EtfProduct"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "EtfEnrollment"
  ADD COLUMN "units" DECIMAL(48,24),
  ADD COLUMN "entryPriceUsd" DECIMAL(24,8),
  ADD COLUMN "closePriceUsd" DECIMAL(24,8),
  ADD COLUMN "closeValueUsd" DECIMAL(36,8);

UPDATE "EtfEnrollment" enrollment
SET
  "entryPriceUsd" = product."currentPriceUsd",
  "units" = ROUND(enrollment."principalUsd" / product."currentPriceUsd", 24)
FROM "EtfProduct" product
WHERE product."id" = enrollment."productId";

ALTER TABLE "EtfEnrollment"
  ALTER COLUMN "units" SET NOT NULL,
  ALTER COLUMN "entryPriceUsd" SET NOT NULL;

ALTER TABLE "AccountMetrics"
  ADD COLUMN "etfUnrealizedPnlUsd" DECIMAL(36,8) NOT NULL DEFAULT 0;
