-- client 17/12: a lead's budget may be per m² («sqm»; null = the total); a broker's lead says whose the mobiles are,
-- and keeps its company (a brokerage) on the lead instead of the Companies sheet
ALTER TABLE "sales"."Lead" ADD COLUMN "budgetUnit" TEXT;
ALTER TABLE "sales"."Lead" ADD COLUMN "phoneOwner" TEXT;
ALTER TABLE "sales"."Lead" ADD COLUMN "brokerCompany" TEXT;
