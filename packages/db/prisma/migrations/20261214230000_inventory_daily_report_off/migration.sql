-- client 14/12: the Daily Report is out of the system — the inventory's daily report too (switched off, kept)
UPDATE "kpi"."ScheduledReport" SET "on" = false WHERE "kind" = 'auto' AND "content" = 'inventory' AND "freq" = 'daily';
