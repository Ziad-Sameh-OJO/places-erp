/**
 * 1.17 · M-01 Q5, 2.3 + 4 Nov meeting: a lead its salesperson marked No Answer moves on noAnswer.hours (24) after the
 * mark: to the next salesperson of the area as Fresh (who must try and mark it too before it moves again; if they do
 * nothing, the SLA job takes it), and on the rotation the rules name (3rd) to Telesales. The rule is noAnswerStep()
 * in @places/domain. Idempotent: the move is claimed on the same mark (stage, salesperson, naMarkedAt) in the same
 * transaction as its Activity, audit and notification, so a rerun or the salesperson acting meanwhile wins.
 */
import { areaPool, lockRouting, prisma, saveRouting, type Prisma } from "@places/db";
import { type Channel, LeadRouter, type LeadRules, OWNER, durationText, eventByKey, localDate, noAnswerStep, lineOf, routeKey } from "@places/domain";
import { type Told, leadRules, ownerOf, tellRule } from "../leads.ts";

const TELESALES = "telesales"; // role key (seed-data/roles.json)
const OFF_EVENT = "lead.telesales_off";
const OFF_DAY = "noAnswerTelesalesOff"; // the Cairo day Operations last heard it (Setting)

interface Lead { id: string; code: string; name: string; area: string; type: string; assignedToId: string | null; naMarkedAt: Date | null; rotation: number }

/** `pinned`: the saved «قواعد الليدز» unless given (the e2e pins them, so another test changing them can't move its clock). */
export async function noAnswerTick(now = new Date(), pinned?: LeadRules): Promise<{ next: number; telesales: number }> {
  const done = { next: 0, telesales: 0 };
  const rules = pinned ?? (await leadRules());
  const marked = await prisma.lead.findMany({
    // draft null: a lead in his «Draft leads» (draft "calls", client 14/12) waits there; rotated, it would vanish from every list
    where: { stage: "NO_ANSWER", ownedByTelesales: false, draft: null, archivedAt: null, assignedToId: { not: null }, naMarkedAt: { lte: new Date(now.getTime() - rules.noAnswer.hours * 3_600_000) } },
    select: { id: true, code: true, name: true, area: true, type: true, assignedToId: true, naMarkedById: true, naMarkedAt: true, rotation: true },
  });
  let off = false; // the chosen Telesales is gone and a lead needed him
  for (const lead of marked) {
    const step = noAnswerStep(lead, now, rules);
    if (step === "telesales" && !off && rules.noAnswer.telesales) off = !(await prisma.employee.findFirst({ where: { ...activeTelesales, userId: rules.noAnswer.telesales }, select: { id: true } }));
    const next = step === "next" ? await toNextSalesperson(lead, rules, now) : null;
    const telesales = step === "telesales" ? await toTelesales(lead, rules, now) : null;
    if (next) done.next++;
    if (telesales) done.telesales++;
    await (next ?? telesales)?.push();
  }
  if (off) await (await tellTelesalesOff(now))?.push();
  return done;
}

/**
 * Review Q4: the Telesales in «قواعد الليدز» is disabled (or no longer Telesales): the leads go to the first active one
 * (telesalesOf), or stay with the salesperson if there's none; Operations and the admins hear it once a Cairo day.
 */
async function tellTelesalesOff(now: Date): Promise<Told | null> {
  const today = localDate(now), event = eventByKey(OFF_EVENT)!;
  const fallback = await prisma.employee.findFirst({ where: activeTelesales, select: { name: true }, orderBy: { name: "asc" } });
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`INSERT INTO "system"."Setting" ("key", "value", "updatedAt") VALUES (${OFF_DAY}, '""'::jsonb, now()) ON CONFLICT ("key") DO NOTHING`;
    const [row] = await tx.$queryRaw<Array<{ value: unknown }>>`SELECT "value" FROM "system"."Setting" WHERE "key" = ${OFF_DAY} FOR UPDATE`;
    if (row?.value === today) return null; // already told today
    await tx.setting.update({ where: { key: OFF_DAY }, data: { value: today } });
    const rule = await tx.notificationRule.findUnique({ where: { event: OFF_EVENT } });
    const text = `الـ Telesales اللي في قواعد الليدز (No Answer) متوقف · ${fallback ? `الليدز بتروح لـ ${fallback.name} لحد ما تختاروا حد تاني` : "مفيش Telesales شغال · الليدز فاضلة مع السيلز"}`; // i18n-part: both endings have their pairs
    return tellRule(tx, { to: rule?.toRoles ?? event.toRoles, ch: (rule?.channels ?? event.channels) as readonly Channel[] }, null, { text, link: "/settings", important: event.important, event: OFF_EVENT });
  });
}

/** Demo: «No Answer: عدّى 24 ساعة عند فلان وراح لـ فلان (رجع Fresh)», and the new salesperson is told. */
async function toNextSalesperson(lead: Lead, rules: LeadRules, now: Date): Promise<Told | null> {
  return prisma.$transaction(async (tx) => {
    // the day's rotation order (1.23), the same one a new lead takes
    const router = new LeadRouter(await lockRouting(tx, localDate(now)));
    // the whole pool, the one it leaves skipped in place: a pool without him would shift whose turn the cursor points at
    const next = router.next(routeKey(lead.area, lineOf(lead.type)), await areaPool(tx, lead.area, localDate(now), lead.type), lead.assignedToId);
    if (!next) return null; // nobody else covers the area: it waits with its salesperson
    if (!(await move(tx, lead, { assignedToId: next, ownedByTelesales: false }, now))) return null;
    await saveRouting(tx, router.snapshot());
    const [from, to] = await Promise.all([ownerOf(lead.assignedToId, tx), ownerOf(next, tx)]);
    await record(tx, lead, `No Answer: عدّى ${durationText(rules.noAnswer.hours * 60)} عند ${from?.name ?? "—"} وراح لـ ${to?.name ?? "—"} (رجع Fresh)`, next, "next");
    return tellRule(tx, { to: [OWNER], ch: rules.newLead.ch }, to, { text: `ليد ${lead.name} جالك بعد No Answer عند ${from?.name ?? "—"}`, link: link(lead), important: false, event: "lead.assigned" });
  });
}

/** Demo: «الروتيشن رقم 3: الليد راح لـ Telesales (فلانة)», and noAnswer.notify is told. Telesales keeps it: no SLA. */
async function toTelesales(lead: Lead, rules: LeadRules, now: Date): Promise<Told | null> {
  return prisma.$transaction(async (tx) => {
    const telesales = await telesalesOf(tx, rules);
    if (!telesales) return null;
    if (!(await move(tx, lead, { assignedToId: telesales.id, ownedByTelesales: true }, now))) return null;
    const owner = await ownerOf(telesales.id, tx);
    await record(tx, lead, `الروتيشن رقم ${lead.rotation + 1}: الليد راح لـ Telesales (${telesales.name})`, telesales.id, "telesales");
    return tellRule(tx, rules.noAnswer.notify, owner, { text: `ليد ${lead.name} رجعلك في الروتيشن التالت`, link: link(lead), important: false, event: "lead.assigned" });
  });
}

/** The move itself, only if it is still the same No Answer mark; a fresh start with the new holder (14.7: without the old comments). */
async function move(tx: Prisma.TransactionClient, lead: Lead, to: { assignedToId: string; ownedByTelesales: boolean }, now: Date): Promise<boolean> {
  const moved = await tx.lead.updateMany({
    where: { id: lead.id, stage: "NO_ANSWER", assignedToId: lead.assignedToId, naMarkedAt: lead.naMarkedAt, draft: null, archivedAt: null },
    data: { ...to, assignedAt: now, commentsFrom: now, stage: "FRESH", touched: false, firstActionAt: null, slaWarnedAt: null, naMarkedAt: null, naMarkedById: null, naRemindedAt: null, rotation: { increment: 1 } },
  });
  return moved.count === 1;
}

async function record(tx: Prisma.TransactionClient, lead: Lead, text: string, to: string, kind: "next" | "telesales") {
  await tx.leadActivity.create({ data: { leadId: lead.id, kind: "assign", text, byUserId: null } });
  await tx.auditLog.create({ data: { module: "leads", entity: "Lead", entityId: lead.id, action: "no-answer-rotate", userId: null,
    before: { assignedToId: lead.assignedToId, stage: "NO_ANSWER", rotation: lead.rotation }, after: { assignedToId: to, stage: "FRESH", rotation: lead.rotation + 1, to: kind } } });
}

const activeTelesales = { user: { status: { not: "DISABLED" as const }, roles: { some: { role: { key: TELESALES } } } } };

/**
 * «الـ Telesales اللي بيستلم» from the rules (a user id); none chosen — or the chosen one disabled (review Q4) → the
 * first person with the Telesales role (the demo's Hadeer). Only someone still working here.
 */
async function telesalesOf(tx: Prisma.TransactionClient, rules: LeadRules): Promise<{ id: string; name: string } | null> {
  const pick = (where: Prisma.EmployeeWhereInput) => tx.employee.findFirst({ where, select: { id: true, name: true }, orderBy: { name: "asc" } });
  return (rules.noAnswer.telesales ? await pick({ ...activeTelesales, userId: rules.noAnswer.telesales }) : null) ?? pick(activeTelesales);
}

const link = (lead: Lead) => `/leads?open=${lead.id}`;
