-- client 17/12: every account moves to its official @places-egy.com email; the person keeps everything else (department,
-- team, Team Leader, roles, leads, deals…). Abdelrahman Bayoumi and Ahmed Ashraf keep theirs until the company makes
-- their official ones. The HR account takes hr.manager@ (Basant El-Sawy is out of the list).
UPDATE "access"."User" u
SET "email" = m."new"
FROM (VALUES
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
  ('nancy.islam@places.com', 'nancy.eslam@places-egy.com')
) AS m("old", "new")
WHERE lower(u."email") = m."old"
  AND NOT EXISTS (SELECT 1 FROM "access"."User" x WHERE x."email" = m."new");

-- client 17/12: Sara Abdelhalim's account is closed (she leaves the inventory team; her role is decided later). Closed,
-- not deleted: her history stays, and the account can be opened again once her role is set. Like «إيقاف الحساب»:
-- her sessions and any live link go at once.
UPDATE "access"."User" SET "status" = 'DISABLED' WHERE "email" = 'sara.abdelhalim@places.com';
DELETE FROM "access"."Session" s USING "access"."User" u WHERE s."userId" = u."id" AND u."email" = 'sara.abdelhalim@places.com';
DELETE FROM "access"."AuthToken" t USING "access"."User" u WHERE t."userId" = u."id" AND u."email" = 'sara.abdelhalim@places.com';

-- client 17/12: one default password for every account, set on the server only (DEFAULT_PASSWORD, never in the code).
-- An account on it signs in with it and must make its own password before anything else.
ALTER TABLE "access"."User" ADD COLUMN "defaultPassword" BOOLEAN NOT NULL DEFAULT false;
UPDATE "access"."User"
SET "defaultPassword" = true, "status" = 'ACTIVE', "failedLogins" = 0, "lockedUntil" = NULL
WHERE "status" <> 'DISABLED';
