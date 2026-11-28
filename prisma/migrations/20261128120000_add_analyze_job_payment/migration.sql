-- AlterTable
ALTER TABLE "analyze_jobs" ADD COLUMN     "payerAccount" TEXT,
ADD COLUMN     "paymentNetwork" TEXT,
ADD COLUMN     "paymentTxHash" TEXT;

