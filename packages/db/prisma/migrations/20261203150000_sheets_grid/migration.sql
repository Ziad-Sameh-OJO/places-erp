-- «شيتس · الحسابات» (client 29/11, clarified): not a fixed table but a free grid the accountant fills like Excel — his own
-- columns (text, number or date) and rows, nothing calculated. Replaces the fixed pay / receive table of 20261203140000.
DROP TABLE "ops"."SheetEntry";

CREATE TABLE "ops"."SheetColumn" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SheetColumn_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ops"."SheetRow" (
    "id" TEXT NOT NULL,
    "cells" JSONB NOT NULL DEFAULT '{}',
    "position" INTEGER NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SheetRow_pkey" PRIMARY KEY ("id")
);

-- the grid exports to Excel: the accounts' keepers get «يصدّر» too, where their matrix is still the default
UPDATE "access"."RolePermission" rp
SET "actions" = ARRAY['view', 'create', 'edit', 'delete', 'export']::TEXT[]
FROM "access"."Role" r
WHERE rp."roleId" = r."id" AND r."key" IN ('admin', 'officemgr', 'accountant') AND rp."module" = 'sheets_accounts'
  AND rp."actions" = ARRAY['view', 'create', 'edit', 'delete']::TEXT[];
