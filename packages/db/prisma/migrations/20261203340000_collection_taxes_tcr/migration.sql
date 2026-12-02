-- client 2/12 (Nancy + Ahmed Ashraf): taxes and deductions on a deal's collection, the remainder Ahmed expects, and
-- one TCR per salesperson per collection.

-- one collection makes a TCR per salesperson now (the old ones stay: one per collection, employeeId null)
DROP INDEX "sales"."Tcr_paymentId_key";

ALTER TABLE "sales"."Payment" ADD COLUMN     "charity" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "charityPct" DECIMAL(5,2) NOT NULL DEFAULT 0,
ADD COLUMN     "closes" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "externalCommission" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "incomeTax" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "invoicePurchase" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "net" DECIMAL(14,2),
ADD COLUMN     "officeManager" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "officeManagerPct" DECIMAL(5,2) NOT NULL DEFAULT 0,
ADD COLUMN     "opsCommission" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "rest" DECIMAL(14,2),
ADD COLUMN     "restDueOn" DATE,
ADD COLUMN     "restNotifiedAt" TIMESTAMP(3),
ADD COLUMN     "revenueId" TEXT,
ADD COLUMN     "tl" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "tlPct" DECIMAL(5,2) NOT NULL DEFAULT 0,
ADD COLUMN     "vat" DECIMAL(14,2) NOT NULL DEFAULT 0;

ALTER TABLE "sales"."Tcr" ADD COLUMN     "commission" DECIMAL(14,2),
ADD COLUMN     "employeeId" TEXT,
ADD COLUMN     "pct" DECIMAL(5,2),
ADD COLUMN     "share" DECIMAL(14,2);

CREATE INDEX "Payment_restDueOn_idx" ON "sales"."Payment"("restDueOn");
CREATE INDEX "Tcr_employeeId_idx" ON "sales"."Tcr"("employeeId");
CREATE UNIQUE INDEX "Tcr_paymentId_employeeId_key" ON "sales"."Tcr"("paymentId", "employeeId");

-- «نسبة نانسي» (0.5% of every deal's NET): its own line under «مصروفات بيعية» (53), next to the other commissions
INSERT INTO "finance"."Account" ("id", "code", "name", "parentId", "nature", "fixed", "createdAt")
SELECT 'acc-om-commission-5318', '5318', 'عمولة Office Manager', "id", 'dr', true, CURRENT_TIMESTAMP FROM "finance"."Account" WHERE "code" = '53'
ON CONFLICT ("code") DO NOTHING;
