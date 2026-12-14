-- AlterTable
ALTER TABLE "finance"."TreasuryMove" ADD COLUMN     "rewardPeriod" TEXT;

-- AlterTable
ALTER TABLE "hr"."Employee" ADD COLUMN     "quarterBonus" DECIMAL(14,2) NOT NULL DEFAULT 0;

