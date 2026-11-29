-- «شيتس» (client 29/11): the accountant's free grid (his own columns and rows, filled by hand like Excel, nothing
-- calculated) and the folders (their files and the Company Profile's
-- are File rows tied by entity).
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

CREATE TABLE "ops"."SheetFolder" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SheetFolder_pkey" PRIMARY KEY ("id")
);

-- The three new modules in the M-09 matrix. The seed builds a role once, so seeded databases get the defaults here
-- (ON CONFLICT: a matrix the Office Manager already set is left as it is).
INSERT INTO "access"."RolePermission" ("roleId", "module", "actions")
SELECT r."id", 'sheets_accounts', ARRAY['view', 'create', 'edit', 'delete', 'export']::TEXT[]
FROM "access"."Role" r WHERE r."key" IN ('admin', 'officemgr', 'accountant')
ON CONFLICT ("roleId", "module") DO NOTHING;

INSERT INTO "access"."RolePermission" ("roleId", "module", "actions")
SELECT r."id", 'sheets_folders', ARRAY['view', 'create', 'edit', 'delete']::TEXT[]
FROM "access"."Role" r WHERE r."key" IN ('admin', 'officemgr')
ON CONFLICT ("roleId", "module") DO NOTHING;

-- everyone sees and downloads the Company Profile; marketing (Rahma) and the heads upload a new one
INSERT INTO "access"."RolePermission" ("roleId", "module", "actions")
SELECT r."id", 'sheets_profile', CASE WHEN r."key" IN ('admin', 'officemgr', 'marketing') THEN ARRAY['view', 'edit']::TEXT[] ELSE ARRAY['view']::TEXT[] END
FROM "access"."Role" r
ON CONFLICT ("roleId", "module") DO NOTHING;
