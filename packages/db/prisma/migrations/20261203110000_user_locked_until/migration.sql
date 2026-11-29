-- Client 29/11 «يقفل ربع ساعه و بعدين يتفتح»: a lock lasts 15 minutes instead of waiting for an admin.
ALTER TABLE "access"."User" ADD COLUMN "lockedUntil" TIMESTAMP(3);

-- Accounts locked under the old rule open now: their lock is far past 15 minutes.
UPDATE "access"."User" SET "status" = 'ACTIVE', "failedLogins" = 0 WHERE "status" = 'LOCKED';
