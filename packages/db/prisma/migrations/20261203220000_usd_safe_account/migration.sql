-- client 2/12 · «خزنة الدولار» is account 11106 under «الخزينة» (111), a safe like its siblings (kind treasury, fixed)
INSERT INTO "finance"."Account" ("id", "code", "name", "parentId", "nature", "kind", "fixed", "createdAt")
SELECT 'acc-usd-11106', '11106', 'خزنة الدولار', "id", 'dr', 'treasury', true, CURRENT_TIMESTAMP FROM "finance"."Account" WHERE "code" = '111'
ON CONFLICT ("code") DO NOTHING;

-- every dollar movement now posts in pounds on 11106: the day's rate, the other account, the entry (null on the older moves)
ALTER TABLE "finance"."UsdMove" ADD COLUMN "rate" DECIMAL(12,4),
ADD COLUMN "counterId" TEXT,
ADD COLUMN "entryId" TEXT;

CREATE UNIQUE INDEX "UsdMove_entryId_key" ON "finance"."UsdMove"("entryId");

ALTER TABLE "finance"."UsdMove" ADD CONSTRAINT "UsdMove_counterId_fkey" FOREIGN KEY ("counterId") REFERENCES "finance"."Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;
