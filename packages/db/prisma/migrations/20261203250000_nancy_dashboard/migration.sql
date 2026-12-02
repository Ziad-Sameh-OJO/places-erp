-- client 2/12 «Team tasks»: the people the Office Manager picked to show on her dashboard (user ids); empty = everyone.
ALTER TABLE "access"."User" ADD COLUMN "dashboardPeople" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- client 2/12 «Nancy Dashboard»: the Office Manager gets her own dashboard (Ahmed Islam's, with today's attendance and her
-- team's tasks); a layout already set by hand stays.
UPDATE "access"."User" u SET "dashboard" = 'nancy'
WHERE u."dashboard" IS NULL AND EXISTS (
  SELECT 1 FROM "access"."UserRole" ur JOIN "access"."Role" r ON r."id" = ur."roleId" WHERE ur."userId" = u."id" AND r."key" = 'officemgr'
);
