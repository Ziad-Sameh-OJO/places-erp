-- finance, client 2/12 «الربحية»: which input each Seats column holds (one column per role), and two more fixed columns
-- every row has, after «المساحة» and «الحالة»: the building's fit-out and its other expenses (one-time totals).
ALTER TABLE "ops"."SheetColumn" ADD COLUMN "profitRole" TEXT;
CREATE UNIQUE INDEX "SheetColumn_profitRole_key" ON "ops"."SheetColumn"("profitRole");

INSERT INTO "ops"."SheetColumn" ("id", "name", "type", "fixed", "position", "createdById", "updatedAt")
VALUES ('sheet-fixed-fitout', 'التشطيب', 'number', 'fitout', 2, 'system', CURRENT_TIMESTAMP),
       ('sheet-fixed-expenses', 'مصاريف تانية', 'number', 'expenses', 3, 'system', CURRENT_TIMESTAMP)
ON CONFLICT DO NOTHING;
