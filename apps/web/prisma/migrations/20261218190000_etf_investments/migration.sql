ALTER TYPE "TxnType" ADD VALUE IF NOT EXISTS 'ETF_INVESTMENT';
ALTER TYPE "TxnType" ADD VALUE IF NOT EXISTS 'ETF_PROFIT';
ALTER TYPE "TxnType" ADD VALUE IF NOT EXISTS 'ETF_CLOSE';
ALTER TYPE "LedgerTransactionKind" ADD VALUE IF NOT EXISTS 'ETF_INVESTMENT';
ALTER TYPE "LedgerTransactionKind" ADD VALUE IF NOT EXISTS 'ETF_PROFIT';
ALTER TYPE "LedgerTransactionKind" ADD VALUE IF NOT EXISTS 'ETF_CLOSE';

CREATE TYPE "EtfEnrollmentSource" AS ENUM ('USER', 'ADMIN');
CREATE TYPE "EtfEnrollmentStatus" AS ENUM ('OPEN', 'CLOSED');

CREATE TABLE "EtfProduct" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "available" BOOLEAN NOT NULL DEFAULT false,
  "minInvestmentUsd" DECIMAL(36,8) NOT NULL,
  "maxInvestmentUsd" DECIMAL(36,8) NOT NULL,
  "capacityUsd" DECIMAL(36,8),
  "dailyRatePercent" DECIMAL(12,8) NOT NULL,
  "lockPeriodDays" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EtfProduct_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "EtfEnrollment" (
  "id" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "principalUsd" DECIMAL(36,8) NOT NULL,
  "dailyRatePercent" DECIMAL(12,8) NOT NULL,
  "lockPeriodDays" INTEGER NOT NULL DEFAULT 0,
  "source" "EtfEnrollmentSource" NOT NULL,
  "enrolledById" TEXT,
  "status" "EtfEnrollmentStatus" NOT NULL DEFAULT 'OPEN',
  "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "nextAccrualAt" TIMESTAMP(3) NOT NULL,
  "accruedDays" INTEGER NOT NULL DEFAULT 0,
  "profitPaidUsd" DECIMAL(36,8) NOT NULL DEFAULT 0,
  "closedAt" TIMESTAMP(3),
  "closedById" TEXT,
  "idempotencyKey" TEXT NOT NULL,
  "requestFingerprint" TEXT NOT NULL,
  "closeIdempotencyKey" TEXT,
  "closeFingerprint" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EtfEnrollment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EtfProduct_code_key" ON "EtfProduct"("code");
CREATE INDEX "EtfProduct_available_createdAt_idx" ON "EtfProduct"("available", "createdAt");
CREATE UNIQUE INDEX "EtfEnrollment_userId_idempotencyKey_key" ON "EtfEnrollment"("userId", "idempotencyKey");
CREATE UNIQUE INDEX "EtfEnrollment_userId_closeIdempotencyKey_key" ON "EtfEnrollment"("userId", "closeIdempotencyKey");
CREATE INDEX "EtfEnrollment_userId_status_openedAt_idx" ON "EtfEnrollment"("userId", "status", "openedAt");
CREATE INDEX "EtfEnrollment_status_nextAccrualAt_idx" ON "EtfEnrollment"("status", "nextAccrualAt");
CREATE INDEX "EtfEnrollment_productId_status_idx" ON "EtfEnrollment"("productId", "status");

ALTER TABLE "EtfEnrollment"
  ADD CONSTRAINT "EtfEnrollment_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "EtfProduct"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "EtfEnrollment_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
