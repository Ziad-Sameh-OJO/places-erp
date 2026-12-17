/**
 * 1.16 the SLA job (M-01 Q4, 2.4) against the real database and API, with a controlled clock: the warning once at
 * 2h30 of working time, the pull at 3h to the next salesperson of the area, the holiday times on an official holiday
 * range, nothing twice when the job runs again. The clock is set in January 2020 (Cairo +02:00, before any real
 * lead), so the job leaves the other test files’ leads alone, and every lead is created up front so the salespeople's
 * counts don't change under the other files. Ibrahim Samir, Mohamed Khaled and Abdelrahman Salah (on leave) are
 * salespeople no other test uses; Heba is Operations (told of a pull by default), Abdallah Sleem a Team Leader (warned
 * by default). The rules are pinned to the defaults: lead-rules.e2e changes the saved ones while this file runs.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { DEFAULT_LEAD_RULES } from "@places/domain";

// in-app only here: mail-outbox.e2e reads the whole mail queue, so this file must not queue emails to seeded people
const D = DEFAULT_LEAD_RULES;
const RULES = { ...D, sla: { ...D.sla, warn: { ...D.sla.warn, ch: ["app" as const] }, pull: { ...D.sla.pull, ch: ["app" as const] } } };
import { leadSlaTick } from "../../worker/src/processors/lead-sla.ts";
import { call, session } from "./helpers.ts";

const stamp = String(Date.now());
const AREA = `E2E SLA ${stamp}`;
const at = (iso: string) => new Date(`${iso}+02:00`);
let sales1: { id: string; userId: string }, sales2: { id: string; userId: string }, away: { id: string }, heba: string, abdallah: string;
let cookie1: string, cookie2: string;
const L: Record<"main" | "touched" | "interested" | "telesales" | "evening" | "eid" | "calls", { id: string; code: string; name: string }> = {} as never;

before(async () => {
  const emp = (email: string) => prisma.employee.findFirstOrThrow({ where: { user: { email } }, select: { id: true, userId: true } });
  [sales1, sales2, away] = await Promise.all([emp("ibrahem.samir@places-egy.com"), emp("mohamed.khaled@places-egy.com"), emp("abdelrahman.salah@places-egy.com")]);
  // the third salesperson of the area is on approved leave all January: the rotation must skip him (1.15)
  await prisma.leaveRequest.create({ data: { employeeId: away.id, type: "annual", fromDay: new Date("2020-01-01"), toDay: new Date("2020-01-31"), days: 26, status: "CLOSED_BY_HR", reason: `E2E SLA ${stamp}` } });
  [heba, abdallah] = (await Promise.all([emp("hebasalah@places-egy.com"), emp("abdallah.sleem@places-egy.com")])).map((e) => e.userId);
  [cookie1, cookie2] = await Promise.all([session("ibrahem.samir@places-egy.com"), session("mohamed.khaled@places-egy.com")]);
  await prisma.setting.upsert({ where: { key: "areaRouting" }, update: {}, create: { key: "areaRouting", value: {} } });
  await prisma.$executeRaw`UPDATE "system"."Setting" SET "value" = jsonb_set("value", ARRAY[${AREA}], ${JSON.stringify([sales1.id, away.id, sales2.id])}::jsonb) WHERE "key" = 'areaRouting'`;
  L.main = await lead(at("2020-01-05T11:00:00")); // a Sunday
  L.touched = await lead(at("2020-01-05T11:00:00"), { touched: true });
  L.interested = await lead(at("2020-01-05T11:00:00"), { stage: "INTERESTED" });
  L.telesales = await lead(at("2020-01-05T11:00:00"), { ownedByTelesales: true });
  L.evening = await lead(at("2020-01-09T18:00:00")); // a Thursday evening
  L.eid = await lead(at("2020-01-12T10:00:00")); // the first day of the holiday range below
  L.calls = await lead(at("2020-01-05T11:00:00"), { draft: "calls" }); // client 14/12: sent to him from the Taken back, in his «Draft leads»
  await prisma.holiday.create({ data: { from: new Date("2020-01-12"), to: new Date("2020-01-13"), label: `E2E SLA ${stamp}` } });
});

after(async () => {
  const leads = await prisma.lead.findMany({ where: { code: { startsWith: `L-S${stamp}` } }, select: { id: true } });
  await prisma.auditLog.deleteMany({ where: { entity: "Lead", entityId: { in: leads.map((l) => l.id) } } });
  await prisma.notification.deleteMany({ where: { text: { contains: `E2E ${stamp}` } } });
  await prisma.lead.deleteMany({ where: { code: { startsWith: `L-S${stamp}` } } });
  await prisma.holiday.deleteMany({ where: { label: `E2E SLA ${stamp}` } });
  await prisma.leaveRequest.deleteMany({ where: { reason: `E2E SLA ${stamp}` } });
  await prisma.$executeRaw`UPDATE "system"."Setting" SET "value" = "value" - ${AREA} WHERE "key" = 'areaRouting'`;
  await prisma.$executeRaw`UPDATE "system"."Setting" SET "value" = jsonb_set("value", '{cursor}', ("value"->'cursor') - ARRAY[${AREA}, ${`${AREA}|rent`}, ${`${AREA}|sale`}]::text[]) WHERE "key" = 'routing'`;
  await prisma.$disconnect();
});

let n = 0;
const lead = (assignedAt: Date, extra: object = {}) => prisma.lead.create({ data: {
  code: `L-S${stamp}${++n}`, name: `E2E ${stamp} SLA ${n}`, phones: [`0102${stamp.slice(-7)}${n}`], area: AREA, type: "Rent",
  channel: "Facebook", assignedToId: sales1.id, assignedAt, createdById: "e2e", ...extra,
} });
const told = (userId: string, text: string) => prisma.notification.findMany({ where: { userId, text: { contains: text } } });

test("2h30 of working time → the Team Leaders are warned once; 3h → pulled to the next salesperson, Operations told", async () => {
  const l = L.main, name = l.name;

  assert.equal((await leadSlaTick(at("2020-01-05T13:29:00"), RULES)).warned, 0);
  assert.equal((await leadSlaTick(at("2020-01-05T13:30:00"), RULES)).warned, 1);
  assert.equal((await leadSlaTick(at("2020-01-05T13:45:00"), RULES)).warned, 0); // never twice
  const warns = await told(abdallah, `تنبيه SLA: ${name}`);
  assert.equal(warns.length, 1);
  assert.ok(warns[0]!.text.startsWith(`تنبيه SLA: ${name} (${l.code}) من غير أكشن عند `), warns[0]!.text);
  assert.equal(warns[0]!.important, true);
  assert.ok((await prisma.lead.findUniqueOrThrow({ where: { id: l.id } })).slaWarnedAt);

  const pulled = await leadSlaTick(at("2020-01-05T14:00:00"), RULES);
  assert.equal(pulled.pulled, 1);
  const moved = await prisma.lead.findUniqueOrThrow({ where: { id: l.id } });
  assert.equal(moved.assignedToId, sales2.id);
  assert.equal(moved.assignedAt?.toISOString(), at("2020-01-05T14:00:00").toISOString()); // a fresh clock with the new salesperson
  assert.equal(moved.slaWarnedAt, null);
  assert.equal(moved.commentsFrom?.toISOString(), at("2020-01-05T14:00:00").toISOString()); // 14.7: the old comments hidden from the new one
  assert.equal((await leadSlaTick(at("2020-01-05T14:00:00"), RULES)).pulled, 0); // a rerun at the same minute changes nothing

  const activity = await prisma.leadActivity.findFirstOrThrow({ where: { leadId: l.id } });
  assert.match(activity.text, /^اتسحب أوتوماتيك من .+ بعد 3 ساعات من غير أكشن، وراح لـ .+$/);
  const audit = await prisma.auditLog.findMany({ where: { entity: "Lead", entityId: l.id, action: "auto-pull" } });
  assert.equal(audit.length, 1);
  assert.deepEqual(audit[0]!.after, { assignedToId: sales2.id, assignedAt: at("2020-01-05T14:00:00").toISOString() });
  assert.equal((await told(heba, `الليد ${l.code} (${name}) اتسحب`)).length, 1);

  // scope follows the lead: the new salesperson opens it, the one it was pulled from no longer can
  assert.equal((await call(`/leads/${l.id}`, { cookie: cookie2 })).status, 200);
  assert.equal((await call(`/leads/${l.id}`, { cookie: cookie1 })).status, 404);

  // with the next salesperson it starts again: warned at his own 2h30, pulled back to the rotation's next at 3h
  assert.equal((await leadSlaTick(at("2020-01-05T16:30:00"), RULES)).warned, 1);
  assert.equal((await leadSlaTick(at("2020-01-05T17:00:00"), RULES)).pulled, 1);
  assert.equal((await prisma.lead.findUniqueOrThrow({ where: { id: l.id } })).assignedToId, sales1.id);
});

test("an action stops the clock: a touched, non-Fresh or Telesales lead is never warned nor pulled; nor one in his «Draft leads»", async () => {
  await leadSlaTick(at("2020-01-05T18:00:00"), RULES);
  for (const l of [L.touched, L.interested, L.telesales, L.calls]) {
    const now = await prisma.lead.findUniqueOrThrow({ where: { id: l.id } });
    assert.equal(now.assignedToId, sales1.id);
    assert.equal(now.slaWarnedAt, null);
  }
  // pulled, it would have kept draft «calls» with someone else: out of every list (its clock starts when he moves it)
  assert.equal((await prisma.lead.findUniqueOrThrow({ where: { id: L.calls.id } })).draft, "calls");
});

test("after hours the clock waits: a lead that came Thursday 18:00 is pulled Saturday 13:00 (Friday off)", async () => {
  const l = L.evening;
  await leadSlaTick(at("2020-01-10T23:00:00"), RULES); // Friday night: still 1 working hour
  assert.equal((await prisma.lead.findUniqueOrThrow({ where: { id: l.id } })).slaWarnedAt, null);
  await leadSlaTick(at("2020-01-11T12:59:00"), RULES);
  assert.equal((await prisma.lead.findUniqueOrThrow({ where: { id: l.id } })).assignedToId, sales1.id);
  await leadSlaTick(at("2020-01-11T13:00:00"), RULES);
  assert.equal((await prisma.lead.findUniqueOrThrow({ where: { id: l.id } })).assignedToId, sales2.id);
});

test("on an official holiday range the holiday times apply: warn at 22 hours, pull at 24", async () => {
  const l = L.eid; // the holiday is 12–13 January
  await leadSlaTick(at("2020-01-12T14:00:00"), RULES); // a working day would have pulled it by now
  assert.equal((await prisma.lead.findUniqueOrThrow({ where: { id: l.id } })).assignedToId, sales1.id);
  assert.equal((await leadSlaTick(at("2020-01-13T08:00:00"), RULES)).warned >= 1, true);
  assert.ok((await prisma.lead.findUniqueOrThrow({ where: { id: l.id } })).slaWarnedAt);
  await leadSlaTick(at("2020-01-13T09:59:00"), RULES);
  assert.equal((await prisma.lead.findUniqueOrThrow({ where: { id: l.id } })).assignedToId, sales1.id);
  await leadSlaTick(at("2020-01-13T10:00:00"), RULES);
  const moved = await prisma.lead.findUniqueOrThrow({ where: { id: l.id } });
  assert.equal(moved.assignedToId, sales2.id);
  assert.match((await prisma.leadActivity.findFirstOrThrow({ where: { leadId: l.id } })).text, /بعد 24 ساعة من غير أكشن/);
});

// Last in this file: its clock (Sunday 19 January, after every tick above) also reaches the leads above, already checked.
test("1.23 the pull follows the day's rotation order like a new lead: who fingerprinted first, then Operations' order by hand", async () => {
  const DAY = "2020-01-19", ORDER = `rotationOrder:${DAY}`;
  const third = await prisma.employee.findFirstOrThrow({ where: { user: { email: "mohamed.sami@places-egy.com" } }, select: { id: true } });
  const areas = [`E2E DAY ${stamp}`, `E2E HAND ${stamp}`];
  // saved order: sales1 (holds the lead), sales2, then the third; today the third fingerprinted 10:50, sales2 11:20
  for (const a of areas) await prisma.$executeRaw`UPDATE "system"."Setting" SET "value" = jsonb_set("value", ARRAY[${a}], ${JSON.stringify([sales1.id, sales2.id, third.id])}::jsonb) WHERE "key" = 'areaRouting'`;
  await prisma.attendanceDay.createMany({ data: [
    { employeeId: third.id, day: new Date(DAY), checkInAt: at(`${DAY}T10:50:00`), source: "system" },
    { employeeId: sales2.id, day: new Date(DAY), checkInAt: at(`${DAY}T11:20:00`), source: "system" },
  ] });
  try {
    const byPrint = await lead(at(`${DAY}T11:00:00`), { area: areas[0] });
    await leadSlaTick(at(`${DAY}T14:00:00`), RULES);
    assert.equal((await prisma.lead.findUniqueOrThrow({ where: { id: byPrint.id } })).assignedToId, third.id, "the saved order would have given sales2");
    assert.ok(await prisma.auditLog.findFirst({ where: { entity: "Lead", entityId: byPrint.id, action: "auto-pull", after: { path: ["assignedToId"], equals: third.id } } }));

    // Operations put sales2 first for that day («ترتيب الروتيشن النهارده» by hand): it wins over the fingerprint
    await prisma.setting.create({ data: { key: ORDER, value: [sales2.id] } });
    const byHand = await lead(at(`${DAY}T15:00:00`), { area: areas[1] });
    await leadSlaTick(at(`${DAY}T18:00:00`), RULES);
    assert.equal((await prisma.lead.findUniqueOrThrow({ where: { id: byHand.id } })).assignedToId, sales2.id);
  } finally {
    await prisma.setting.deleteMany({ where: { key: ORDER } });
    await prisma.attendanceDay.deleteMany({ where: { day: new Date(DAY), employeeId: { in: [third.id, sales2.id] } } });
    for (const a of areas) {
      await prisma.$executeRaw`UPDATE "system"."Setting" SET "value" = "value" - ${a} WHERE "key" = 'areaRouting'`;
      await prisma.$executeRaw`UPDATE "system"."Setting" SET "value" = jsonb_set("value", '{cursor}', ("value"->'cursor') - ARRAY[${a}, ${`${a}|rent`}, ${`${a}|sale`}]::text[]) WHERE "key" = 'routing'`;
    }
  }
});
