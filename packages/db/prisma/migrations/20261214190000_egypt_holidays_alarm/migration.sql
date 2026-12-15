-- Nancy 14/12: an alarm before each official holiday (a week before, the day before) to whoever has the HR information.
ALTER TABLE "system"."Holiday" ADD COLUMN "weekAlarmAt" TIMESTAMP(3), ADD COLUMN "dayAlarmAt" TIMESTAMP(3);

-- …and Egypt's official holidays of 2027 in the calendar, so nobody has to type them. The Hijri ones (the two Eids,
-- the Hijri new year, the Prophet's birthday) depend on the moon: marked «تقريبي» until the government announces them;
-- HR corrects the dates in Settings › Official holidays. A day the calendar already has isn't added twice.
INSERT INTO "system"."Holiday" ("id", "from", "to", "label")
SELECT 'hol2027' || v.n, v.f::date, v.t::date, v.label
FROM (VALUES
  (1,  '2027-01-07', '2027-01-07', 'عيد الميلاد المجيد'),
  (2,  '2027-01-25', '2027-01-25', 'عيد الشرطة وثورة 25 يناير'),
  (3,  '2027-03-10', '2027-03-12', 'عيد الفطر (تقريبي)'),
  (4,  '2027-04-25', '2027-04-25', 'عيد تحرير سيناء'),
  (5,  '2027-05-01', '2027-05-01', 'عيد العمال'),
  (6,  '2027-05-03', '2027-05-03', 'شم النسيم'),
  (7,  '2027-05-15', '2027-05-18', 'وقفة عرفات وعيد الأضحى (تقريبي)'),
  (8,  '2027-06-06', '2027-06-06', 'رأس السنة الهجرية (تقريبي)'),
  (9,  '2027-06-30', '2027-06-30', 'ثورة 30 يونيو'),
  (10, '2027-07-23', '2027-07-23', 'ثورة 23 يوليو'),
  (11, '2027-08-15', '2027-08-15', 'المولد النبوي الشريف (تقريبي)'),
  (12, '2027-10-06', '2027-10-06', 'عيد القوات المسلحة')
) AS v(n, f, t, label)
WHERE NOT EXISTS (
  SELECT 1 FROM "system"."Holiday" h WHERE h."from" <= v.t::date AND h."to" >= v.f::date
);
