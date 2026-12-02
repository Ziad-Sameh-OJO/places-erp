-- client 2/12 «الكولز»: the new «calls» module in the M-09 matrix. The seed builds a role once, so seeded databases get
-- the defaults here (ON CONFLICT: a matrix the Office Manager already set is left as it is).
INSERT INTO "access"."RolePermission" ("roleId", "module", "actions")
SELECT r."id", 'calls', CASE
  WHEN r."key" IN ('admin', 'officemgr') THEN ARRAY['view', 'create', 'edit', 'approve', 'delete', 'import', 'export']::TEXT[]
  WHEN r."key" = 'ops' THEN ARRAY['view', 'edit', 'approve']::TEXT[]
  ELSE ARRAY['view', 'edit']::TEXT[] END
FROM "access"."Role" r WHERE r."key" IN ('admin', 'officemgr', 'ops', 'tl', 'sales')
ON CONFLICT ("roleId", "module") DO NOTHING;

-- AlterTable
ALTER TABLE "sales"."LeadCall" ADD COLUMN     "callRowId" TEXT,
ADD COLUMN     "once" TEXT,
ALTER COLUMN "leadId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "sales"."CallSheet" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "channel" TEXT,
    "source" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "reason" TEXT,
    "listRequestId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "CallSheet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales"."CallRow" (
    "id" TEXT NOT NULL,
    "sheetId" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "name" TEXT,
    "company" TEXT,
    "outcome" TEXT,
    "comment" TEXT,
    "actedAt" TIMESTAMP(3),
    "leadId" TEXT,
    "line" INTEGER NOT NULL,

    CONSTRAINT "CallRow_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CallSheet_listRequestId_key" ON "sales"."CallSheet"("listRequestId");

-- CreateIndex
CREATE INDEX "CallSheet_ownerId_source_status_idx" ON "sales"."CallSheet"("ownerId", "source", "status");

-- CreateIndex
CREATE INDEX "CallSheet_status_createdAt_idx" ON "sales"."CallSheet"("status", "createdAt");

-- CreateIndex
CREATE INDEX "CallRow_sheetId_line_idx" ON "sales"."CallRow"("sheetId", "line");

-- CreateIndex
CREATE INDEX "LeadCall_callRowId_idx" ON "sales"."LeadCall"("callRowId");

-- CreateIndex
CREATE UNIQUE INDEX "LeadCall_byUserId_once_key" ON "sales"."LeadCall"("byUserId", "once");

-- AddForeignKey
ALTER TABLE "sales"."LeadCall" ADD CONSTRAINT "LeadCall_callRowId_fkey" FOREIGN KEY ("callRowId") REFERENCES "sales"."CallRow"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales"."CallRow" ADD CONSTRAINT "CallRow_sheetId_fkey" FOREIGN KEY ("sheetId") REFERENCES "sales"."CallSheet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

