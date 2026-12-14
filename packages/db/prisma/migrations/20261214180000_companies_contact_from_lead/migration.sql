-- Nancy 14/12: a company that came into the Companies sheet from a lead before 10/12 holds its name and category
-- only. Fill what it lacks from its first lead (the person, the first mobile, the email); nothing typed by hand is
-- overwritten.
UPDATE "sales"."Company" AS c
SET "contactName" = COALESCE(c."contactName", l."name"),
    "number"      = COALESCE(c."number", NULLIF(l."phones"[1], '')),
    "email"       = COALESCE(c."email", l."email")
FROM (
  SELECT DISTINCT ON ("companyId") "companyId", "name", "phones", "email"
  FROM "sales"."Lead"
  WHERE "companyId" IS NOT NULL
  ORDER BY "companyId", "createdAt" ASC
) AS l
WHERE l."companyId" = c."id"
  AND (c."contactName" IS NULL OR c."number" IS NULL OR c."email" IS NULL)
  -- a number already held by another company of the same name would break the sheet's (name, number) key
  AND NOT EXISTS (
    SELECT 1 FROM "sales"."Company" o
    WHERE o."id" <> c."id" AND o."name" = c."name" AND o."number" = COALESCE(c."number", NULLIF(l."phones"[1], ''))
  );
