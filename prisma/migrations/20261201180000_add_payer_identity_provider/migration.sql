-- AlterTable
ALTER TABLE "analyze_jobs" ADD COLUMN     "payerIdentityProvider" TEXT;

-- AlterTable
ALTER TABLE "concordium_payments" ADD COLUMN     "payerIdentityProvider" TEXT;
