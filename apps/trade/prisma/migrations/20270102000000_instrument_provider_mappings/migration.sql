CREATE TABLE "InstrumentProviderMapping" (
    "id" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "externalSymbol" TEXT NOT NULL,
    "endpoint" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "InstrumentProviderMapping_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "InstrumentProviderMapping_symbol_provider_key"
ON "InstrumentProviderMapping"("symbol", "provider");

CREATE INDEX "InstrumentProviderMapping_provider_enabled_priority_idx"
ON "InstrumentProviderMapping"("provider", "enabled", "priority");

ALTER TABLE "InstrumentProviderMapping"
ADD CONSTRAINT "InstrumentProviderMapping_symbol_fkey"
FOREIGN KEY ("symbol") REFERENCES "Instrument"("symbol")
ON DELETE CASCADE ON UPDATE CASCADE;
