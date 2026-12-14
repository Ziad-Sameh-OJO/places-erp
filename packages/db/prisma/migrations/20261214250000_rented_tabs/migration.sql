-- client 14/12: the «Rented» sheet split into tabs like the client's Excel; Manar edits them afterwards
CREATE TABLE "inventory"."RentedTab" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "areas" TEXT[],
    "sort" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RentedTab_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "RentedTab_name_key" ON "inventory"."RentedTab"("name");

ALTER TABLE "inventory"."Unit" ADD COLUMN "rentedTabId" TEXT;
CREATE INDEX "Unit_rentedTabId_idx" ON "inventory"."Unit"("rentedTabId");
ALTER TABLE "inventory"."Unit" ADD CONSTRAINT "Unit_rentedTabId_fkey" FOREIGN KEY ("rentedTabId") REFERENCES "inventory"."RentedTab"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- the tabs the client asked for, with the areas already on the settings list (the rest Manar picks in the tab's edit)
INSERT INTO "inventory"."RentedTab" ("id", "name", "areas", "sort") VALUES
  ('rented-new-cairo', 'Rented New Cairo', ARRAY['القاهرة الجديدة', 'التجمع الخامس'], 1),
  ('rented-sheraton', 'Rented Sheraton', ARRAY[]::TEXT[], 2),
  ('rented-mostakbal', 'Rented Mostakbal City', ARRAY[]::TEXT[], 3),
  ('rented-downtown', 'Rented Downtown', ARRAY[]::TEXT[], 4),
  ('rented-zayed', 'Rented Zayed', ARRAY['الشيخ زايد'], 5),
  ('rented-new-capital', 'Rented New Capital', ARRAY['العاصمة الإدارية'], 6),
  ('rented-clinic', 'Rented Clinic', ARRAY[]::TEXT[], 7);
