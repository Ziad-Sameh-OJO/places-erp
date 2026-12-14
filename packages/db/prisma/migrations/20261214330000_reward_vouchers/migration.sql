-- AlterTable
ALTER TABLE "finance"."TreasuryMove" ADD COLUMN     "rewardKind" TEXT;

-- CreateIndex
CREATE INDEX "TreasuryMove_kind_date_idx" ON "finance"."TreasuryMove"("kind", "date");

