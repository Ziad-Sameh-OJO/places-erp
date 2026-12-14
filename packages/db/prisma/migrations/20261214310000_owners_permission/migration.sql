-- client 14/12 (Nancy): «الملاك» (owners) is its own permission, apart from «العملاء» (clients). Everyone keeps what
-- they had: whoever holds clients holds owners with the same actions (roles and per-person overrides); the Inventory
-- Manager's role (Manar), who keeps the owners already, gets owners — view and logging an update — without clients.
INSERT INTO "access"."RolePermission" ("roleId", "module", "actions")
SELECT "roleId", 'owners', "actions" FROM "access"."RolePermission" WHERE "module" = 'clients'
ON CONFLICT ("roleId", "module") DO NOTHING;

INSERT INTO "access"."PermissionOverride" ("userId", "module", "actions")
SELECT "userId", 'owners', "actions" FROM "access"."PermissionOverride" WHERE "module" = 'clients'
ON CONFLICT DO NOTHING;

INSERT INTO "access"."RolePermission" ("roleId", "module", "actions")
SELECT "id", 'owners', ARRAY['view', 'create'] FROM "access"."Role" WHERE "key" = 'inventory'
ON CONFLICT ("roleId", "module") DO NOTHING;
