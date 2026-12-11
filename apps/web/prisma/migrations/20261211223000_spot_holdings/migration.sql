ALTER TYPE "TxnType" ADD VALUE IF NOT EXISTS 'SPOT_TRADE';
ALTER TYPE "LedgerTransactionKind" ADD VALUE IF NOT EXISTS 'SPOT_TRADE';
CREATE TYPE "SpotTradeSide" AS ENUM ('BUY', 'SELL');

ALTER TABLE "Instrument"
  ADD COLUMN "spotEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "spotFeeBps" DECIMAL(8,4) NOT NULL DEFAULT 0;

CREATE TABLE "SpotHolding" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "symbol" TEXT NOT NULL,
  "quantity" DECIMAL(36,8) NOT NULL DEFAULT 0,
  "averageCostUsd" DECIMAL(36,8) NOT NULL DEFAULT 0,
  "realizedPnlUsd" DECIMAL(36,8) NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SpotHolding_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SpotTrade" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "symbol" TEXT NOT NULL,
  "side" "SpotTradeSide" NOT NULL,
  "quantity" DECIMAL(36,8) NOT NULL,
  "unitPrice" DECIMAL(24,8) NOT NULL,
  "grossAmountUsd" DECIMAL(36,8) NOT NULL,
  "feeUsd" DECIMAL(36,8) NOT NULL,
  "cashAmountUsd" DECIMAL(36,8) NOT NULL,
  "quoteAt" TIMESTAMP(3) NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "requestFingerprint" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SpotTrade_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SpotHolding_userId_symbol_key" ON "SpotHolding"("userId", "symbol");
CREATE INDEX "SpotHolding_userId_quantity_idx" ON "SpotHolding"("userId", "quantity");
CREATE UNIQUE INDEX "SpotTrade_userId_idempotencyKey_key" ON "SpotTrade"("userId", "idempotencyKey");
CREATE INDEX "SpotTrade_userId_createdAt_idx" ON "SpotTrade"("userId", "createdAt");
CREATE INDEX "SpotTrade_symbol_createdAt_idx" ON "SpotTrade"("symbol", "createdAt");

ALTER TABLE "SpotHolding"
  ADD CONSTRAINT "SpotHolding_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "SpotHolding_symbol_fkey"
  FOREIGN KEY ("symbol") REFERENCES "Instrument"("symbol") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SpotTrade"
  ADD CONSTRAINT "SpotTrade_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "SpotTrade_symbol_fkey"
  FOREIGN KEY ("symbol") REFERENCES "Instrument"("symbol") ON DELETE RESTRICT ON UPDATE CASCADE;
