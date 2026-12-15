-- client 14/12: «Company» / «Not in inventory sheet» on a deal's Seller side, and Manar's list of agents that count as «Company»
ALTER TABLE "sales"."Deal" ADD COLUMN "sellerSide" TEXT;

CREATE TABLE "inventory"."CompanyAgent" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT,
    "outsideAgentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CompanyAgent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CompanyAgent_employeeId_key" ON "inventory"."CompanyAgent"("employeeId");
CREATE UNIQUE INDEX "CompanyAgent_outsideAgentId_key" ON "inventory"."CompanyAgent"("outsideAgentId");

-- a deal not collected yet on a unit added from the deal itself («مش في الانفنتوري شيت») → «Not in inventory sheet»;
-- a collected one keeps the commissions already posted on it
UPDATE "sales"."Deal" d SET "sellerSide" = 'outside'
FROM "inventory"."Unit" u
WHERE d."unitId" = u."id" AND d."status" IN ('PENDING_REVIEW', 'APPROVED')
  AND (u."comment" LIKE 'من صفقة%' OR u."comment" = 'اتضافت من صفقة · كمّلي بياناتها')
  AND NOT EXISTS (SELECT 1 FROM "sales"."Payment" p WHERE p."dealId" = d."id");
