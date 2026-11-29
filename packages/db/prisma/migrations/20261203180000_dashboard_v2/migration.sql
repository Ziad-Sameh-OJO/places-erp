-- client 29/11 · the owners' dashboard v2

-- «عدد الإعلانات» per channel, typed by marketing
CREATE TABLE "marketing"."AdCount" (
    "id" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "channel" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdCount_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AdCount_day_idx" ON "marketing"."AdCount"("day");

-- «رصيد لله»: its own safe under «الخزينة» (111), like the other safes (kind treasury, fixed)
INSERT INTO "finance"."Account" ("id", "code", "name", "parentId", "nature", "kind", "fixed", "createdAt")
SELECT 'acc-charity-11105', '11105', 'حساب لله', "id", 'dr', 'treasury', true, CURRENT_TIMESTAMP FROM "finance"."Account" WHERE "code" = '111'
ON CONFLICT ("code") DO NOTHING;

-- Safwat gets exactly Ahmed Islam's dashboard
UPDATE "access"."User" SET "dashboard" = 'ahmed' WHERE "dashboard" = 'safwat';

-- «Near to Close» 7 days without an action (was 14)
UPDATE "system"."Setting" SET "value" = '7'::jsonb, "updatedAt" = CURRENT_TIMESTAMP WHERE "key" = 'dashboardStaleNearClose' AND "value" = '14'::jsonb;
