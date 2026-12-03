-- AlterTable
ALTER TABLE "hr"."Employee" ADD COLUMN     "payMethod" TEXT;

-- CreateTable
CREATE TABLE "finance"."PayrollAdjustment" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "original" DECIMAL(14,2) NOT NULL,
    "value" DECIMAL(14,2) NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "byId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayrollAdjustment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PayrollAdjustment_month_idx" ON "finance"."PayrollAdjustment"("month");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollAdjustment_userId_month_field_key" ON "finance"."PayrollAdjustment"("userId", "month", "field");
