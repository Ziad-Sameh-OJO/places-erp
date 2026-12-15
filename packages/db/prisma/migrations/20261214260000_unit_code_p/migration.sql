-- client 14/12: a unit's code starts with «P» in place of «U» (U-908 → P-908); new units go on from the same number
UPDATE "inventory"."Unit" SET "code" = 'P-' || substr("code", 3) WHERE "code" LIKE 'U-%';
-- the codes kept as text on other records follow
UPDATE "inventory"."ListRequest" SET "unitCodes" = ARRAY(SELECT CASE WHEN c LIKE 'U-%' THEN 'P-' || substr(c, 3) ELSE c END FROM unnest("unitCodes") AS c) WHERE EXISTS (SELECT 1 FROM unnest("unitCodes") AS c WHERE c LIKE 'U-%');
UPDATE "marketing"."BroadcastSend" SET "otherUnits" = ARRAY(SELECT CASE WHEN c LIKE 'U-%' THEN 'P-' || substr(c, 3) ELSE c END FROM unnest("otherUnits") AS c) WHERE EXISTS (SELECT 1 FROM unnest("otherUnits") AS c WHERE c LIKE 'U-%');
