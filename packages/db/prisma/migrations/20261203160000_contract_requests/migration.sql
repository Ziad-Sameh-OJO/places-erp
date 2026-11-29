-- «طلب عقد» (client 29/11, Nancy): the salesperson asks for the contract (rent or sale, its data and attachments),
-- Operations writes it outside the system and uploads the PDF, which makes it active. Existing contracts keep their
-- data: they are rent, in pounds, already active.
ALTER TYPE "finance"."ContractStatus" ADD VALUE 'REQUESTED' BEFORE 'ACTIVE';

ALTER TABLE "finance"."Contract"
  ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'rent',
  ADD COLUMN "language" TEXT NOT NULL DEFAULT 'ar',
  ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'EGP',
  ADD COLUMN "signedOn" DATE,
  ADD COLUMN "terms" JSONB,
  ADD COLUMN "parties" JSONB,
  ADD COLUMN "address" TEXT,
  ADD COLUMN "space" DECIMAL(10,2),
  ADD COLUMN "activatedAt" TIMESTAMP(3);

-- the deposit («التأمين») is collected and held, never rent; the advance and a sale's down payment are marked too
ALTER TABLE "finance"."Installment" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'installment';

-- a dollar installment is paid in pounds at the rate entered that day: both are kept
ALTER TABLE "finance"."InstallmentPayment" ADD COLUMN "rate" DECIMAL(12,4), ADD COLUMN "amountEgp" DECIMAL(14,2);

-- Operations sees every contract request and uploads the contract («import»: upload, without recording payments,
-- terminating or approving values); the Office Manager may fix a request's data too. The seed builds a role once, so
-- seeded databases get it here — a matrix the Office Manager already changed is left as it is.
INSERT INTO "access"."RolePermission" ("roleId", "module", "actions")
SELECT r."id", 'contracts', ARRAY['view', 'import']::TEXT[]
FROM "access"."Role" r WHERE r."key" = 'ops'
ON CONFLICT ("roleId", "module") DO NOTHING;

UPDATE "access"."RolePermission" rp
SET "actions" = ARRAY['view', 'import']::TEXT[]
FROM "access"."Role" r
WHERE rp."roleId" = r."id" AND r."key" = 'officemgr' AND rp."module" = 'contracts' AND rp."actions" = ARRAY['view']::TEXT[];
