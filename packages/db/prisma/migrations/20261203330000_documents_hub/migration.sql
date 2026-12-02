-- «المستندات» = every document request (client, Nancy 2/12). A WordTemplate is now a document TYPE the Office Manager
-- defines herself: its boxes (kind, required, order), who requests it, who prepares it, who approves / is told, and an
-- optional Word file. A WordDocument is a request: the boxes it was asked with (so editing a type never breaks it), an
-- optional link (lead / client / Done Deal), the preparer's PDF, and the contract it made.
ALTER TABLE "system"."WordTemplate" ALTER COLUMN "fileId" DROP NOT NULL;
ALTER TABLE "system"."WordTemplate" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'custom';
ALTER TABLE "system"."WordTemplate" ADD COLUMN "prepareRoles" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "system"."WordTemplate" ADD COLUMN "prepareUserIds" TEXT[] DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "system"."WordDocument" ADD COLUMN "fields" JSONB;
ALTER TABLE "system"."WordDocument" ADD COLUMN "leadId" TEXT;
ALTER TABLE "system"."WordDocument" ADD COLUMN "clientId" TEXT;
ALTER TABLE "system"."WordDocument" ADD COLUMN "dealId" TEXT;
ALTER TABLE "system"."WordDocument" ADD COLUMN "linkLabel" TEXT;
ALTER TABLE "system"."WordDocument" ADD COLUMN "resultFileId" TEXT;
ALTER TABLE "system"."WordDocument" ADD COLUMN "contractId" TEXT;
ALTER TABLE "system"."WordDocument" ADD COLUMN "preparedById" TEXT;
ALTER TABLE "system"."WordDocument" ADD COLUMN "preparedAt" TIMESTAMP(3);
CREATE INDEX "WordDocument_dealId_idx" ON "system"."WordDocument"("dealId");

-- The Word blanks of 25 Nov become optional text boxes (domain docField reads them the same way; this keeps the rows plain).
UPDATE "system"."WordTemplate" t SET "fields" = COALESCE((
  SELECT jsonb_agg(f || jsonb_build_object('kind', COALESCE(f->>'kind', 'text'), 'required', COALESCE((f->>'required')::boolean, false), 'options', COALESCE(f->'options', '[]'::jsonb)) ORDER BY n)
  FROM jsonb_array_elements(t."fields") WITH ORDINALITY AS x(f, n)
), '[]'::jsonb);

-- The client's starting types (2/12), with a first set of boxes she edits; each goes to whoever prepares it as a task.
-- Requested by everyone with «المستندات: يضيف»; a receipt is prepared by the accountants, the rest by Operations.
INSERT INTO "system"."WordTemplate" ("id", "name", "kind", "fields", "prepareRoles", "mode", "active", "createdById", "updatedAt")
SELECT gen_random_uuid()::TEXT, 'عقد كوميشن باير', 'custom', '[{"id": 1, "label": "اسم العميل", "kind": "text", "required": true, "options": []}, {"id": 2, "label": "الشركة", "kind": "text", "required": false, "options": []}, {"id": 3, "label": "الوحدة / المشروع", "kind": "text", "required": true, "options": []}, {"id": 4, "label": "قيمة الكوميشن", "kind": "money", "required": true, "options": []}, {"id": 5, "label": "تاريخ التوقيع", "kind": "date", "required": false, "options": []}]'::jsonb, ARRAY['ops']::TEXT[], 'notify', true, 'system', CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "system"."WordTemplate" WHERE "name" = 'عقد كوميشن باير' AND "archivedAt" IS NULL);
INSERT INTO "system"."WordTemplate" ("id", "name", "kind", "fields", "prepareRoles", "mode", "active", "createdById", "updatedAt")
SELECT gen_random_uuid()::TEXT, 'عقد كوميشن سيلر', 'custom', '[{"id": 1, "label": "اسم المالك", "kind": "text", "required": true, "options": []}, {"id": 2, "label": "الشركة", "kind": "text", "required": false, "options": []}, {"id": 3, "label": "الوحدة / المشروع", "kind": "text", "required": true, "options": []}, {"id": 4, "label": "قيمة الكوميشن", "kind": "money", "required": true, "options": []}, {"id": 5, "label": "تاريخ التوقيع", "kind": "date", "required": false, "options": []}]'::jsonb, ARRAY['ops']::TEXT[], 'notify', true, 'system', CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "system"."WordTemplate" WHERE "name" = 'عقد كوميشن سيلر' AND "archivedAt" IS NULL);
INSERT INTO "system"."WordTemplate" ("id", "name", "kind", "fields", "prepareRoles", "mode", "active", "createdById", "updatedAt")
SELECT gen_random_uuid()::TEXT, 'إيصال استلام نقدية', 'custom', '[{"id": 1, "label": "استلمنا من", "kind": "text", "required": true, "options": []}, {"id": 2, "label": "المبلغ", "kind": "money", "required": true, "options": []}, {"id": 3, "label": "وذلك عن", "kind": "text", "required": true, "options": []}, {"id": 4, "label": "التاريخ", "kind": "date", "required": true, "options": []}]'::jsonb, ARRAY['accountant']::TEXT[], 'notify', true, 'system', CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "system"."WordTemplate" WHERE "name" = 'إيصال استلام نقدية' AND "archivedAt" IS NULL);
INSERT INTO "system"."WordTemplate" ("id", "name", "kind", "fields", "prepareRoles", "mode", "active", "createdById", "updatedAt")
SELECT gen_random_uuid()::TEXT, 'Draft Exclusive', 'custom', '[{"id": 1, "label": "اسم المالك", "kind": "text", "required": true, "options": []}, {"id": 2, "label": "الوحدة / المشروع", "kind": "text", "required": true, "options": []}, {"id": 3, "label": "السعر المطلوب", "kind": "money", "required": false, "options": []}, {"id": 4, "label": "مدة الحصرية", "kind": "text", "required": false, "options": []}, {"id": 5, "label": "تاريخ البداية", "kind": "date", "required": false, "options": []}]'::jsonb, ARRAY['ops']::TEXT[], 'notify', true, 'system', CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "system"."WordTemplate" WHERE "name" = 'Draft Exclusive' AND "archivedAt" IS NULL);
INSERT INTO "system"."WordTemplate" ("id", "name", "kind", "fields", "prepareRoles", "mode", "active", "createdById", "updatedAt")
SELECT gen_random_uuid()::TEXT, 'HOT · Heads of Terms', 'custom', '[{"id": 1, "label": "الطرف الأول", "kind": "text", "required": true, "options": []}, {"id": 2, "label": "الطرف التاني", "kind": "text", "required": true, "options": []}, {"id": 3, "label": "الوحدة / المشروع", "kind": "text", "required": true, "options": []}, {"id": 4, "label": "القيمة", "kind": "money", "required": false, "options": []}, {"id": 5, "label": "التاريخ", "kind": "date", "required": false, "options": []}, {"id": 6, "label": "ملاحظات", "kind": "text", "required": false, "options": []}]'::jsonb, ARRAY['ops']::TEXT[], 'notify', true, 'system', CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "system"."WordTemplate" WHERE "name" = 'HOT · Heads of Terms' AND "archivedAt" IS NULL);
INSERT INTO "system"."WordTemplate" ("id", "name", "kind", "fields", "prepareRoles", "mode", "active", "createdById", "updatedAt")
SELECT gen_random_uuid()::TEXT, 'LOI عربي', 'custom', '[{"id": 1, "label": "اسم الشركة", "kind": "text", "required": true, "options": []}, {"id": 2, "label": "الوحدة / المشروع", "kind": "text", "required": true, "options": []}, {"id": 3, "label": "المساحة (م²)", "kind": "number", "required": false, "options": []}, {"id": 4, "label": "القيمة المعروضة", "kind": "money", "required": false, "options": []}, {"id": 5, "label": "التاريخ", "kind": "date", "required": false, "options": []}]'::jsonb, ARRAY['ops']::TEXT[], 'notify', true, 'system', CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "system"."WordTemplate" WHERE "name" = 'LOI عربي' AND "archivedAt" IS NULL);
INSERT INTO "system"."WordTemplate" ("id", "name", "kind", "fields", "prepareRoles", "mode", "active", "createdById", "updatedAt")
SELECT gen_random_uuid()::TEXT, 'LOI إنجليزي', 'custom', '[{"id": 1, "label": "اسم الشركة", "kind": "text", "required": true, "options": []}, {"id": 2, "label": "الوحدة / المشروع", "kind": "text", "required": true, "options": []}, {"id": 3, "label": "المساحة (م²)", "kind": "number", "required": false, "options": []}, {"id": 4, "label": "القيمة المعروضة", "kind": "money", "required": false, "options": []}, {"id": 5, "label": "التاريخ", "kind": "date", "required": false, "options": []}]'::jsonb, ARRAY['ops']::TEXT[], 'notify', true, 'system', CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "system"."WordTemplate" WHERE "name" = 'LOI إنجليزي' AND "archivedAt" IS NULL);

-- «عقد جديد» moves into Documents (client 2/12): the two contracts are built-in types with #640's own form and table.
-- Requested by whoever asked for contracts before (sales and their heads); Operations prepares and uploads them.
INSERT INTO "system"."WordTemplate" ("id", "name", "kind", "fields", "seeRoles", "prepareRoles", "mode", "active", "createdById", "updatedAt")
SELECT gen_random_uuid()::TEXT, 'عقد إيجار', 'rent', '[]'::jsonb, ARRAY['admin','sales','tl','salesdir','resale']::TEXT[], ARRAY['ops']::TEXT[], 'notify', true, 'system', CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "system"."WordTemplate" WHERE "kind" = 'rent' AND "archivedAt" IS NULL);
INSERT INTO "system"."WordTemplate" ("id", "name", "kind", "fields", "seeRoles", "prepareRoles", "mode", "active", "createdById", "updatedAt")
SELECT gen_random_uuid()::TEXT, 'عقد بيع', 'sale', '[]'::jsonb, ARRAY['admin','sales','tl','salesdir','resale']::TEXT[], ARRAY['ops']::TEXT[], 'notify', true, 'system', CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "system"."WordTemplate" WHERE "kind" = 'sale' AND "archivedAt" IS NULL);

-- «المستندات» in the M-09 matrix (PR #637's way: the seed builds a role once, so seeded databases get the defaults here;
-- ON CONFLICT leaves a matrix already set). Everyone requests and sees his own; Operations and the accountants prepare;
-- the heads and the approvers approve; the Super Admin and the Office Manager manage the types («import»).
INSERT INTO "access"."RolePermission" ("roleId", "module", "actions")
SELECT r."id", 'papers', CASE
  WHEN r."key" IN ('admin', 'officemgr') THEN ARRAY['view', 'create', 'edit', 'approve', 'import']::TEXT[]
  WHEN r."key" IN ('ops', 'accountant') THEN ARRAY['view', 'create', 'edit']::TEXT[]
  WHEN r."key" IN ('opshead', 'salesdir', 'tl', 'approver') THEN ARRAY['view', 'create', 'approve']::TEXT[]
  ELSE ARRAY['view', 'create']::TEXT[] END
FROM "access"."Role" r
ON CONFLICT ("roleId", "module") DO NOTHING;
