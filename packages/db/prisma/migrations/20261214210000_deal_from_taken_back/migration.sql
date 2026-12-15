-- client 14/12: a deal closed while its lead was in the Taken back — Alarm to the Office Manager, who decides the target
ALTER TABLE "sales"."Deal" ADD COLUMN "fromTakenBack" BOOLEAN NOT NULL DEFAULT false;
