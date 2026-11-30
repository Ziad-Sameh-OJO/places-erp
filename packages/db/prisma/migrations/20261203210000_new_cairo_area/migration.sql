-- client 29/11 · a lead with no area is «القاهرة الجديدة» (DEFAULT_LEAD_AREA): it joins the areas list where the list was
-- saved already (the seed never touches an existing one; an unsaved list reads LIST_DEFAULTS; its English label is in
-- @places/contracts i18n/seed.ts). Idempotent: a list that has it, as {value, active} or as a plain string, stays as it is.
UPDATE "system"."Setting"
SET "value" = "value" || jsonb_build_array(jsonb_build_object('value', 'القاهرة الجديدة', 'active', true)), "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" = 'areas' AND jsonb_typeof("value") = 'array'
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements("Setting"."value") e WHERE e->>'value' = 'القاهرة الجديدة' OR e #>> '{}' = 'القاهرة الجديدة');
