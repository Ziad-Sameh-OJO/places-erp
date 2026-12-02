-- client 2/12 · «عايزين نلغي السكند كول دي خالص»: «مكالمات التحقق (Second Calls)» is gone.
-- The KPI item that measured it keeps its title, weight and last figure (nobody's score moves), but it is no longer
-- measured: it becomes an open item («لسه ماتحددش بيتحسب من إيه») until the follower / KPI admin replaces it and
-- re-spreads its weight. Every card, so a card copied to the next quarter doesn't carry a metric that no longer exists.
UPDATE "kpi"."KpiItem" SET "metric" = NULL, "params" = '{}' WHERE "metric" = 'secondCalls';

-- the lead's «Second Call Done» record: nothing else reads it (the lines stay on the lead's timeline and in the audit log)
ALTER TABLE "sales"."Lead" DROP COLUMN "verification";
