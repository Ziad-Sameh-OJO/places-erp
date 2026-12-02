-- client 2/12 · M-01: «Safwat Deals» (SAFWAT_DEALS_CHANNEL) joins the channels list where the list was saved already
-- (the seed writes it into a new one). Idempotent: a list that has it, as {value, active} or as a plain string, stays as it is.
UPDATE "system"."Setting"
SET "value" = "value" || jsonb_build_array(jsonb_build_object('value', 'Safwat Deals', 'active', true)), "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" = 'channels' AND jsonb_typeof("value") = 'array'
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements("Setting"."value") e WHERE e->>'value' = 'Safwat Deals' OR e #>> '{}' = 'Safwat Deals');
