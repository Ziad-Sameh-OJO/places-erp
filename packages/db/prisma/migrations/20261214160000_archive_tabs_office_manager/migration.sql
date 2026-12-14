-- client 14/12 · the leads' «Archive» tabs (Taken back, Draft Admin) show to the Office Manager (Nancy) too, who opens
-- them to whoever she wants from «قواعد الليدز ← Taken back». The default has her already; rules saved before get her
-- added to whatever «see» they name (nobody else is taken off).
UPDATE "system"."Setting"
SET "value" = jsonb_set("value", '{draft,see,to}', COALESCE("value"#>'{draft,see,to}', '["ops"]'::jsonb) || '["officemgr"]'::jsonb)
WHERE "key" = 'leadRules' AND "value"#>'{draft,see}' IS NOT NULL AND NOT COALESCE("value"#>'{draft,see,to}', '[]'::jsonb) ? 'officemgr';

UPDATE "system"."Setting"
SET "value" = jsonb_set("value", '{draftAdmin,see,to}', COALESCE("value"#>'{draftAdmin,see,to}', '["ops"]'::jsonb) || '["officemgr"]'::jsonb)
WHERE "key" = 'leadRules' AND "value"#>'{draftAdmin,see}' IS NOT NULL AND NOT COALESCE("value"#>'{draftAdmin,see,to}', '[]'::jsonb) ? 'officemgr';
