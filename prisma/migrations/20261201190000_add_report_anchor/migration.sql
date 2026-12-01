-- CreateEnum
CREATE TYPE "AnchorStatus" AS ENUM ('pending', 'anchored', 'failed', 'skipped');

-- AlterTable
ALTER TABLE "analyze_jobs" ADD COLUMN     "anchorStatus" "AnchorStatus",
ADD COLUMN     "anchorTxHash" TEXT,
ADD COLUMN     "anchoredAt" TIMESTAMP(3),
ADD COLUMN     "reportHash" TEXT;

