-- Nancy 14/12: in Settings › Lists, the Office Manager adds and removes (x) the areas and the channels directly, like
-- the payment plans; the Super Admin keeps it, and the marketing keeps its channels. «مين يعدّل» still changes it later.
INSERT INTO "system"."Setting" ("key", "value", "updatedAt")
VALUES ('listEditors', '{}'::jsonb, now())
ON CONFLICT ("key") DO NOTHING;

UPDATE "system"."Setting"
SET "value" = "value" || jsonb_build_object(
      'areas',    jsonb_build_object('add', '["admin","officemgr"]'::jsonb, 'off', '["admin","officemgr"]'::jsonb),
      'channels', jsonb_build_object('add', '["admin","officemgr","marketing"]'::jsonb, 'off', '["admin","officemgr","marketing"]'::jsonb)
    ),
    "updatedAt" = now()
WHERE "key" = 'listEditors';
