-- client 2/12 «رتّب الداشبورد»: each person's own arrangement of the owners' dashboard; null = the page as it ships.
ALTER TABLE "access"."User" ADD COLUMN "dashboardCards" JSONB;
