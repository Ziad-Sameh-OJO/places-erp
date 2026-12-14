-- AlterTable
ALTER TABLE "sales"."CallRow" ADD COLUMN     "notActiveRowId" TEXT,
ADD COLUMN     "result" TEXT,
ADD COLUMN     "review" TEXT,
ADD COLUMN     "reviewReason" TEXT,
ADD COLUMN     "reviewedAt" TIMESTAMP(3),
ADD COLUMN     "reviewedById" TEXT,
ADD COLUMN     "unitId" TEXT;

-- AlterTable
ALTER TABLE "sales"."LeadDraft" ADD COLUMN     "movedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "CallRow_review_idx" ON "sales"."CallRow"("review");

-- client 14/12: every Team Leader sees the «Taken back» (and sends its leads to his own team)
UPDATE "system"."Setting"
SET "value" = jsonb_set("value", '{draft,see,to}', COALESCE("value"#>'{draft,see,to}', '[]'::jsonb) || '["tl"]'::jsonb)
WHERE "key" = 'leadRules' AND "value"#>'{draft,see}' IS NOT NULL AND NOT COALESCE("value"#>'{draft,see,to}', '[]'::jsonb) ? 'tl';
