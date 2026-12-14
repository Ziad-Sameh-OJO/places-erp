-- client 14/12 (Nancy): Abdallah Sleem is a Team Leader only, like the other Team Leaders: he leaves «Sales»,
-- so he's off the area routing table and the rotation, and no area sends him leads any more.
DELETE FROM "access"."UserRole" ur
USING "access"."User" u, "access"."Role" r
WHERE ur."userId" = u."id" AND ur."roleId" = r."id" AND u."email" = 'abdallah.sleem@places.com' AND r."key" = 'sales'
  AND EXISTS (SELECT 1 FROM "access"."UserRole" x JOIN "access"."Role" xr ON xr."id" = x."roleId" WHERE x."userId" = u."id" AND xr."key" = 'tl');

UPDATE "system"."Setting" s
SET "value" = (
  SELECT COALESCE(jsonb_object_agg(k, COALESCE((SELECT jsonb_agg(e) FROM jsonb_array_elements(v) e WHERE e <> to_jsonb(emp."id")), '[]'::jsonb)), '{}'::jsonb)
  FROM jsonb_each(s."value") AS t(k, v)
)
FROM "hr"."Employee" emp JOIN "access"."User" u ON u."id" = emp."userId"
WHERE s."key" = 'areaRouting' AND u."email" = 'abdallah.sleem@places.com' AND jsonb_typeof(s."value") = 'object';
