-- CreateEnum
CREATE TYPE "ConcordiumPaymentStatus" AS ENUM ('pending', 'completed', 'failed');

-- CreateTable
CREATE TABLE "concordium_payments" (
    "txHash" TEXT NOT NULL,
    "network" TEXT NOT NULL,
    "payer" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "webhookUrl" TEXT,
    "offer" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "status" "ConcordiumPaymentStatus" NOT NULL DEFAULT 'pending',
    "analyzeJobId" TEXT,
    "failureReason" TEXT,
    "lastCheckedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "concordium_payments_pkey" PRIMARY KEY ("txHash")
);

-- CreateIndex
CREATE UNIQUE INDEX "concordium_payments_analyzeJobId_key" ON "concordium_payments"("analyzeJobId");

-- CreateIndex
CREATE INDEX "concordium_payments_status_lastCheckedAt_idx" ON "concordium_payments"("status", "lastCheckedAt");

