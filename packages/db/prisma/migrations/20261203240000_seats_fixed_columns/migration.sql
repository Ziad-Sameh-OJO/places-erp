-- client 2/12: «Seats» gets two columns every row has, first in the grid: «المساحة (م²)» and «الحالة» (Rented / Available).
-- The accountant's own columns keep their order after them; the rows keep their data (the two new cells start empty).
ALTER TABLE "ops"."SheetColumn" ADD COLUMN "fixed" TEXT;
CREATE UNIQUE INDEX "SheetColumn_fixed_key" ON "ops"."SheetColumn"("fixed");

UPDATE "ops"."SheetColumn" SET "position" = "position" + 2
WHERE NOT EXISTS (SELECT 1 FROM "ops"."SheetColumn" WHERE "fixed" IS NOT NULL);

INSERT INTO "ops"."SheetColumn" ("id", "name", "type", "fixed", "position", "createdById", "updatedAt")
VALUES ('sheet-fixed-space', 'المساحة (م²)', 'number', 'space', 0, 'system', CURRENT_TIMESTAMP),
       ('sheet-fixed-status', 'الحالة', 'choice', 'status', 1, 'system', CURRENT_TIMESTAMP)
ON CONFLICT DO NOTHING;
