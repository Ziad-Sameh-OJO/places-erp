-- client 14/12: a new unit's code goes on after the highest code there is (P-908 → P-909), never back below it
SELECT setval('inventory.unit_code_seq', GREATEST(
  (SELECT last_value FROM inventory.unit_code_seq),
  COALESCE((SELECT max(substring("code" from '^P-([0-9]+)$')::bigint) FROM "inventory"."Unit"), 1)
));
