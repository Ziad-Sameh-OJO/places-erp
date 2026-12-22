-- #690 · a paid month keeps what each deduction was made of and how each person was paid
-- AlterTable
ALTER TABLE "finance"."PayrollLine" ADD COLUMN     "deductions" DECIMAL(14,2),
ADD COLUMN     "kpi" DECIMAL(14,2),
ADD COLUMN     "late" DECIMAL(14,2),
ADD COLUMN     "manual" DECIMAL(14,2),
ADD COLUMN     "payMethod" TEXT;

