/**
 * The worker: runs the time-based rules so the API stays fast. Every job is idempotent (safe to run twice) because
 * BullMQ retries on failure. Repeatable jobs are (re)scheduled here at start-up, in Cairo time.
 * A job is listed in JOBS only once its processor exists, so nothing piles up in a queue nobody reads.
 */
// first: imports run in order, and @places/db builds its Prisma client from DATABASE_URL the moment it loads, so
// .env has to be read before it (otherwise every job fails with «credentials (not available)» under `pnpm dev`)
import { env } from "./env.ts";
import { Queue, Worker, type Processor } from "bullmq";
import { prisma, pushSender, webPushTransport } from "@places/db";
import { usePushSender } from "./push.ts";
import { leadSlaTick } from "./processors/lead-sla.ts";
import { noAnswerTick } from "./processors/no-answer.ts";
import { noAnswerReminderTick } from "./processors/no-answer-reminder.ts";
import { draftTick } from "./processors/draft.ts";
import { draftAdminAlarmTick } from "./processors/draft-admin-alarm.ts";
import { visitAlarmTick } from "./processors/visit-alarm.ts";
import { recurringBillsTick } from "./processors/recurring-bills.ts";
import { payrollDueTick } from "./processors/payroll-due.ts";
import { leaveChaseTick } from "./processors/leave-chase.ts";
import { hrActionAlarmTick } from "./processors/hr-action-alarm.ts";
import { holidayAlarmTick } from "./processors/holiday-alarm.ts";
import { ticketSlaTick } from "./processors/ticket-sla.ts";
import { procurementReminderTick } from "./processors/procurement-reminder.ts";
import { mailOutboxTick, mailSender } from "./processors/mail-outbox.ts";
import { staleUploadsTick } from "./processors/stale-uploads.ts";
import { scheduledReportsTick } from "./processors/scheduled-reports.ts";
import { targetPaceTick } from "./processors/target-pace.ts";
import { kpiMidQuarterTick } from "./processors/kpi-mid-quarter.ts";
import { kpiRefreshTick } from "./processors/kpi-refresh.ts";
import { tlThresholdWarnTick } from "./processors/tl-threshold-warn.ts";
import { contractRenewalTick } from "./processors/contract-renewal.ts";
import { clientsInactiveTick } from "./processors/clients-inactive.ts";
import { installmentAlertsTick } from "./processors/installment-alerts.ts";
import { dealRestTick } from "./processors/deal-rest.ts";
import { postReminderTick } from "./processors/post-reminder.ts";
import { staleUnitsTick } from "./processors/stale-units.ts";
import { rentEndingTick } from "./processors/rent-ending.ts";
import { contractExpiryTick } from "./processors/contract-expiry.ts";
import { funDayRemindersTick } from "./processors/fun-day-reminders.ts";
import { warningCheckTick } from "./processors/warning-check.ts";
import { seatsDueTick } from "./processors/seats-due.ts";

const connection = { url: env.REDIS_URL };
// M-14 (51) · 12.10: the jobs' notifications reach the phone too, with the API's VAPID keys (none = push off)
usePushSender(pushSender(prisma, webPushTransport({ publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT })));

const JOBS: Array<{ name: string; pattern: string; processor: Processor }> = [
  { name: "lead-sla", pattern: "* * * * *", processor: () => leadSlaTick() }, // every minute (M-01 2.4)
  { name: "mail-outbox", pattern: "* * * * *", processor: async () => mailOutboxTick(await mailSender(env)) }, // every minute: «الإيميل يتبعت خلال دقيقة» (M-14 2.4)
  { name: "no-answer", pattern: "*/5 * * * *", processor: () => noAnswerTick() }, // every 5 minutes: 24 hours after the mark (M-01 Q5 · 1.17)
  { name: "no-answer-reminder", pattern: "*/5 * * * *", processor: () => noAnswerReminderTick() }, // the «كلّم» Alarm every 4 working hours (M-01 Q5 · 1.18)
  { name: "draft", pattern: "10 * * * *", processor: () => draftTick() }, // hourly: 7 days without a touch → the Draft (1.26)
  { name: "draft-admin-alarm", pattern: "0 11 * * *", processor: () => draftAdminAlarmTick() }, // daily at the start of work: the Draft Admin waiting (1.27)
  { name: "visit-alarm", pattern: "* * * * *", processor: () => visitAlarmTick() }, // every minute (M-01 3.3 · 1.9)
  { name: "recurring-bills", pattern: "0 11 * * *", processor: () => recurringBillsTick() }, // daily at the start of work (M-07 9.16)
  { name: "payroll-due", pattern: "5 11 * * *", processor: () => payrollDueTick() }, // daily: pay day reached and not paid (M-07 9.14)
  { name: "ticket-sla", pattern: "*/5 * * * *", processor: () => ticketSlaTick() }, // every 5 minutes: SLAs are hours long (M-06 2.4)
  { name: "procurement-reminder", pattern: "*/15 * * * *", processor: () => procurementReminderTick() }, // M-08 2.4
  { name: "leave-chase", pattern: "15 * * * *", processor: leaveChaseTick }, // hourly: remind at 24h, escalate at 48h (M-05 7.5)
  { name: "hr-action-alarm", pattern: "0 11 * * *", processor: () => hrActionAlarmTick() }, // daily: «حل الـ HR» due today (M-05 7.8)
  { name: "holiday-alarm", pattern: "0 10 * * *", processor: () => holidayAlarmTick() }, // daily: an official holiday a week / a day away (Nancy 14/12)
  { name: "scheduled-reports", pattern: "*/5 * * * *", processor: () => scheduledReportsTick() }, // 11.10: auto reports at their time, reminders, late notices
  { name: "target-pace", pattern: "0 12 * * *", processor: () => targetPaceTick() }, // 11.8: the TL hears who is under the month's pace
  { name: "kpi-mid-quarter", pattern: "0 11 * * *", processor: () => kpiMidQuarterTick() }, // daily at the start of work: once per card mid-quarter (M-12 2.1 · 11.6)
  { name: "kpi-refresh", pattern: "30 19 * * *", processor: () => kpiRefreshTick() }, // daily after work: the automatic KPI items (M-12 · 11.5)
  { name: "tl-threshold-warn", pattern: "15 11 * * *", processor: () => tlThresholdWarnTick() }, // client 2/12: the TL hears who is near a Threshold, once per person per quarter
  { name: "contract-expiry", pattern: "5 0 * * *", processor: () => contractExpiryTick() }, // just after midnight: past its last day → ended, unit open (6.4)
  { name: "contract-renewal", pattern: "10 11 * * *", processor: () => contractRenewalTick() }, // daily: 90 / 60 / 30 days before the end (M-11 2.4)
  { name: "installment-alerts", pattern: "15 11 * * *", processor: () => installmentAlertsTick() }, // daily: 3 days before, late, 7 days late (M-11 2.4)
  { name: "deal-rest", pattern: "15 11 * * *", processor: () => dealRestTick() }, // daily: the day Ahmed gave for a deal's remainder (client 2/12)
  { name: "stale-uploads", pattern: "0 4 * * *", processor: () => staleUploadsTick() }, // daily at night: uploads never completed (#209)
  { name: "clients-inactive", pattern: "10 11 * * *", processor: () => clientsInactiveTick() }, // daily at the start of work: a year without dealing = Inactive (M-10 3.3)
  { name: "post-reminder", pattern: "* * * * *", processor: () => postReminderTick() }, // every minute: the Content plan Reminder at the post's time (M-04 2.4 · 7.1)
  { name: "stale-units", pattern: "20 11 * * *", processor: () => staleUnitsTick() }, // daily at the start of work: a month without an owner update → a follow-up (M-03 2.4 · 2.17)
  { name: "rent-ending", pattern: "20 11 * * *", processor: () => rentEndingTick() }, // daily at the start of work: a rented Rent unit falls free soon → Manar's alarm (M-03, client 29/11)
  { name: "fun-day-reminders", pattern: "0 * * * *", processor: () => funDayRemindersTick() }, // hourly: the day before and the morning of a fun day, from 09:00 (M-05, HR 15 Nov)
  { name: "warning-check", pattern: "25 11 * * *", processor: () => warningCheckTick() }, // daily at the start of work: who reached HR's warning rules this month (M-05 · HR 15 Nov)
  { name: "seats-due", pattern: "30 11 * * *", processor: () => seatsDueTick() }, // daily at the start of work: a Seats date entering its window, and on its day (finance, client 2/12)
];

const queues: Queue[] = [];
const workers: Worker[] = [];
for (const job of JOBS) {
  const queue = new Queue(job.name, { connection });
  await queue.upsertJobScheduler(`${job.name}-schedule`, { pattern: job.pattern, tz: "Africa/Cairo" });
  const worker = new Worker(job.name, job.processor, { connection, concurrency: 1 });
  worker.on("failed", (j, err) => console.error(`worker: ${job.name} failed (attempt ${j?.attemptsMade ?? "?"}):`, err.message));
  queues.push(queue); workers.push(worker);
  console.log(`worker: registered ${job.name} (${job.pattern}, Africa/Cairo)`);
}
console.log(`worker: up · ${JOBS.length} job(s) registered`);

async function shutdown(signal: string) {
  console.log(`worker: ${signal} · finishing running jobs…`);
  await Promise.all(workers.map((w) => w.close()));
  await Promise.all(queues.map((q) => q.close()));
  await prisma.$disconnect();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
