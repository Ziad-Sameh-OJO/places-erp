-- «Seats» (client 29/11): the grid starts with the columns of the client's «تقرير مباني seats» — what each building costs
-- Places (rent, its yearly rise, payments) and what it brings in (the tenant, revenue, its rise, collections). The two
-- «نسبة الزيادة السنوية» and «تاريخ تطبيق الزيادة السنوية» columns get «الإيجار»/«الإيراد» so they can be told apart.
-- Only on an empty grid: columns the accountant already made are left as they are.
INSERT INTO "ops"."SheetColumn" ("id", "name", "type", "position", "createdById", "updatedAt")
SELECT gen_random_uuid()::TEXT, c.name, c.type, c.pos, 'system', CURRENT_TIMESTAMP
FROM (VALUES
  (1, 'المبنى', 'text'),
  (2, 'نسبة الزيادة السنوية للإيجار %', 'number'),
  (3, 'تاريخ تطبيق زيادة الإيجار', 'date'),
  (4, 'تكلفة الإيجار الشهري', 'number'),
  (5, 'طريقة السداد', 'text'),
  (6, 'مبلغ السداد', 'number'),
  (7, 'تاريخ السداد القادم', 'date'),
  (8, 'المؤجر', 'text'),
  (9, 'الإيراد الشهري', 'number'),
  (10, 'نسبة الزيادة السنوية للإيراد %', 'number'),
  (11, 'تاريخ تطبيق زيادة الإيراد', 'date'),
  (12, 'طريقة التحصيل', 'text'),
  (13, 'مبلغ التحصيل', 'number'),
  (14, 'تاريخ التحصيل', 'date')
) AS c(pos, name, type)
WHERE NOT EXISTS (SELECT 1 FROM "ops"."SheetColumn");
