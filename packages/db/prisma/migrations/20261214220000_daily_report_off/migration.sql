-- client 14/12: the Daily Report is taken out of the system — switched off (kept, not deleted)
UPDATE "kpi"."ScheduledReport" SET "on" = false WHERE "daily" = true;
