-- client 17/12: the company made the last two official emails, Ahmed Ashraf's and Abdelrahman Bayoumi's (the
-- photographer), spelled as sent; everything else on the account stays (as in 20261217100000_official_emails).
UPDATE "access"."User" u
SET "email" = m."new"
FROM (VALUES
  ('abdelrahman.bayoumi@places.com', 'abdelrahman.bayomy@places-egy.com'),
  ('ahmed.ashraf@places.com', 'ahmed.ashraf@places-egy.com')
) AS m("old", "new")
WHERE lower(u."email") = m."old"
  AND NOT EXISTS (SELECT 1 FROM "access"."User" x WHERE x."email" = m."new");

-- M-08 Q44 «فوق الحد»: who approves a purchase above the limit is kept as a list of emails, which the move to the
-- official emails left on the old ones: Ahmed Islam and Mohamed Safwat lost the approval. Each old email in it becomes
-- its new one, in the same order; anything else in the list stays as it is.
UPDATE "system"."Setting" s
SET "value" = (
  SELECT COALESCE(jsonb_agg(COALESCE(m."new", e.v) ORDER BY e.i), '[]'::jsonb)
  FROM jsonb_array_elements_text(s."value") WITH ORDINALITY AS e(v, i)
  LEFT JOIN (VALUES
  ('ahmed.islam@places.com', 'ahmed.eslam@places-egy.com'),
  ('m.safwat@places.com', 'mohamed.safwat@places-egy.com'),
  ('abdallah.sleem@places.com', 'abdallah.sleem@places-egy.com'),
  ('mahmoud.ali@places.com', 'mahmoud.ali@places-egy.com'),
  ('abdelrahman.younes@places.com', 'abdelrhman.younes@places-egy.com'),
  ('mostafa.ezzat@places.com', 'moustafa.ezzat@places-egy.com'),
  ('m.mohsen@places.com', 'mohamed.mohsen@places-egy.com'),
  ('m.eid@places.com', 'mohamed.eid@places-egy.com'),
  ('ahmed.ali@places.com', 'ahmed.ali@places-egy.com'),
  ('ahmed.younes@places.com', 'ahmed.younis@places-egy.com'),
  ('omar.gamal@places.com', 'omar.gamal@places-egy.com'),
  ('ahmed.amr@places.com', 'ahmed.amr@places-egy.com'),
  ('ahmed.medhat@places.com', 'ahmed.medhat@places-egy.com'),
  ('youssef.hosny@places.com', 'youssef.hosny@places-egy.com'),
  ('youssef.safwat@places.com', 'youssef.safwat@places-egy.com'),
  ('ziad.medhat@places.com', 'zeyad.medhat@places-egy.com'),
  ('ahmed.khaled@places.com', 'ahmed.khaled@places-egy.com'),
  ('salah.eldin@places.com', 'salah.eldeen@places-egy.com'),
  ('m.mamdouh@places.com', 'mohamed.mamdouh@places-egy.com'),
  ('m.khaled@places.com', 'mohamed.khaled@places-egy.com'),
  ('abdelrahman.salah@places.com', 'abdelrahman.salah@places-egy.com'),
  ('ibrahim.samir@places.com', 'ibrahem.samir@places-egy.com'),
  ('anas@places.com', 'anasharirah@places-egy.com'),
  ('m.samy@places.com', 'mohamed.sami@places-egy.com'),
  ('hadeer.tarek@places.com', 'hadertarek@places-egy.com'),
  ('heba.salah@places.com', 'hebasalah@places-egy.com'),
  ('manar.ahmed@places.com', 'manarahmed@places-egy.com'),
  ('randa.mohamed@places.com', 'randa.mohamed@places-egy.com'),
  ('marwa.mostafa@places.com', 'marwamostafa@places-egy.com'),
  ('rahma.hassan@places.com', 'rahma.hassan@places-egy.com'),
  ('basant.elsawy@places.com', 'hr.manager@places-egy.com'),
  ('mokhtar.gamal@places.com', 'mokhtar.gamal@places-egy.com'),
  ('nancy.islam@places.com', 'nancy.eslam@places-egy.com'),
  ('abdelrahman.bayoumi@places.com', 'abdelrahman.bayomy@places-egy.com'),
  ('ahmed.ashraf@places.com', 'ahmed.ashraf@places-egy.com')
  ) AS m("old", "new") ON m."old" = lower(e.v)
), "updatedAt" = now()
WHERE s."key" = 'procurementBigApprovers' AND jsonb_typeof(s."value") = 'array';
