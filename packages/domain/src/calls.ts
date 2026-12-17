/**
 * M-01 3.1 · the call log the KPIs read (sources/kpis-q4-2026.md): Telesales makes 100 calls a day, salespeople
 * 50 a week («Calls & Broadcast»), and a new lead gets its first call within 30 minutes of arriving.
 */
import { PLACES_CALENDAR, type WorkCalendar, dayStart, localDate } from "./business-time.ts";
import { normalizePhone } from "./clients.ts";

export const CALL_TARGETS = { telesalesPerDay: 100, salesPerWeek: 50, firstCallMinutes: 30 } as const;

/** Did the first call come within 30 minutes of the lead's arrival? null while nobody has called yet. */
export function firstCallOnTime(arrivedAt: Date, firstCallAt: Date | null, limitMinutes: number = CALL_TARGETS.firstCallMinutes): boolean | null {
  if (!firstCallAt) return null;
  return firstCallAt.getTime() - arrivedAt.getTime() <= limitMinutes * 60_000;
}

export interface CallGoal { readonly period: "day" | "week"; readonly target: number }

/**
 * The call target a person's page shows (demo: «مكالماتك النهارده: … من 100» / «آخر 7 أيام: … من 50»). Not for a Team
 * Leader, even one who also sells (client, 11 Nov: «شيلها من التيم ليدر»).
 */
export function callGoal(roles: readonly string[]): CallGoal | null {
  if (roles.includes("telesales")) return { period: "day", target: CALL_TARGETS.telesalesPerDay };
  if (roles.includes("tl")) return null;
  if (roles.includes("sales")) return { period: "week", target: CALL_TARGETS.salesPerWeek };
  return null;
}

/** Where the goal's count starts: today from Cairo midnight, the week as the last 7 days. */
export function callPeriodStart(goal: CallGoal, now: Date, cal: WorkCalendar = PLACES_CALENDAR): Date {
  return goal.period === "day" ? dayStart(localDate(now, cal), cal) : new Date(now.getTime() - 7 * 24 * 60 * 60_000);
}

/**
 * M-01 · Telesales' «عدد المكالمات اليومية · 100 مكالمة في اليوم» (client, 11 Nov): she writes her day's total calls
 * herself (many aren't on a lead); the day's count is the larger of that and the calls logged on leads. A day she
 * entered a lead from the «By Telesales» channel counts as a full day even under 100.
 */
export const TELESALES_CHANNEL = "By Telesales";

export interface CallDay { entered: number | null; logged: number; telesalesLead: boolean }

/** One day's count for the KPI. */
export function dayCalls(d: CallDay, target: number = CALL_TARGETS.telesalesPerDay): number {
  const calls = Math.max(d.entered ?? 0, d.logged);
  return d.telesalesLead && calls < target ? target : calls;
}

/** The KPI's value: the days' counts over the working days so far (a day with nothing counts 0), to one decimal. */
export function averageDailyCalls(days: readonly CallDay[], workingDays: number, target: number = CALL_TARGETS.telesalesPerDay): number {
  const sum = days.reduce((n, d) => n + dayCalls(d, target), 0);
  return Math.round((sum / Math.max(1, workingDays)) * 10) / 10;
}

/*
 * Client 2/12 «الكولز»: what a salesperson is measured on. Rows land in his Calls page (a sheet the inventory team sent
 * for his List request, a sheet he added himself once Operations approves it, the Draft leads sent to him); an action
 * on a row is ONE call that day, whatever more he does on it the same day. The calls go into the same log as the calls
 * on leads (LeadCall), so the KPI «calls», the Teams table and «مكالماتي» count them. Telesales keep their typed day
 * total: her day is still the larger of it and the logged calls (dayCalls).
 */
export const CALL_OUTCOMES = ["answered", "no_answer", "not_interested", "interested"] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];
export const CALL_OUTCOME_LABEL: Record<CallOutcome, string> = { answered: "رد", no_answer: "مردش", not_interested: "مش مهتم", interested: "مهتم" };

/** A sheet the person added himself waits for Operations; one from the inventory team is approved as it comes. */
export const CALL_SHEET_STATUSES = ["pending", "approved", "rejected"] as const;
export type CallSheetStatus = (typeof CALL_SHEET_STATUSES)[number];

/**
 * The key that makes an action count once: the row (or the Draft lead) and the Cairo day. A second action the same day
 * has the same key (not counted again); the same row another day counts again.
 */
export function callOnceKey(target: { row: string } | { lead: string }, at: Date, cal: WorkCalendar = PLACES_CALENDAR): string {
  return `${"row" in target ? `row:${target.row}` : `lead:${target.lead}`}:${localDate(at, cal)}`;
}

/** The calls a list of actions makes: one per row (or Draft lead) per Cairo day. */
export const countedCalls = (actions: ReadonlyArray<{ target: { row: string } | { lead: string }; at: Date }>, cal: WorkCalendar = PLACES_CALENDAR): number =>
  new Set(actions.map((a) => callOnceKey(a.target, a.at, cal))).size;

export interface CallLine { phone: string; name: string | null; company: string | null }
export interface CallLines { rows: CallLine[]; bad: number[] }

/** Keeps the first row of each number (a sheet repeats numbers), and the lines (1-based) that aren't a number. */
function collect(lines: ReadonlyArray<{ line: number; phone: string; name?: string; company?: string }>): CallLines {
  const rows: CallLine[] = [], bad: number[] = [], seen = new Set<string>();
  for (const l of lines) {
    const phone = normalizePhone(l.phone);
    if (!phone) { bad.push(l.line); continue; }
    if (seen.has(phone)) continue;
    seen.add(phone);
    rows.push({ phone, name: l.name?.trim() || null, company: l.company?.trim() || null });
  }
  return { rows, bad };
}

/** «اكتب الأرقام»: a number per line, then optionally the name and the company (after a comma, a tab or « - »). */
export function callLinesFromText(text: string): CallLines {
  const lines = text.split(/\r?\n/).map((s, i) => ({ s: s.trim(), line: i + 1 })).filter((l) => l.s);
  return collect(lines.map(({ s, line }) => {
    const [phone = "", name, company] = s.split(/\s*[,،\t]\s*|\s+-\s+/);
    return { line, phone, ...(name ? { name } : {}), ...(company ? { company } : {}) };
  }));
}

const NUMBER_HEADER = /^(number|phone|mobile|tel|رقم|الرقم|الموبايل|موبايل|التليفون|تليفون|رقم الموبايل|رقم التليفون)$/i;
const NAME_HEADER = /^(name|client|الاسم|اسم|العميل|اسم العميل)$/i;
const COMPANY_HEADER = /^(company|الشركة|شركة|اسم الشركة)$/i;

/**
 * An Excel sheet of numbers: the number column by its header (else the first column whose cells are numbers), the
 * name and company columns when the sheet names them. Line numbers are the sheet's (headers on line 1).
 */
export function callLinesFromTable(headers: readonly string[], rows: ReadonlyArray<Record<string, string>>): CallLines {
  const find = (re: RegExp) => headers.find((h) => re.test(h.trim()));
  const number = find(NUMBER_HEADER) ?? headers.find((h) => rows.some((r) => normalizePhone(r[h] ?? "")));
  if (!number) return { rows: [], bad: rows.map((_, i) => i + 2) };
  const name = find(NAME_HEADER), company = find(COMPANY_HEADER);
  return collect(rows.map((r, i) => ({ line: i + 2, phone: r[number] ?? "", ...(name && r[name] ? { name: r[name] } : {}), ...(company && r[company] ? { company: r[company] } : {}) })));
}

/*
 * Client 14/12 «الكولز»: what changed.
 * - «Added by me»: one number he adds by hand shows at once — he writes whatever he has (a number, a name, a company),
 *   none required on its own, at least one; a whole sheet still waits for whoever holds «الكولز: يوافق» (the admin
 *   gives it per person on «الصلاحيات»).
 * - «From inventory»: Manar sends units (their owner's number) or Not Active rows straight to a salesperson; he
 *   answers like Marwa (No Answer · Not True · Done, Not True with its feedback), and it lands in the Not Active only
 *   once Manar reviews it.
 * - «Draft leads»: a Team Leader sees the Taken back and sends its leads to his own team only.
 * - The filters: a date range, by the day he called or the day the number reached him.
 */
export interface QuickLine { phone?: string | null | undefined; name?: string | null | undefined; company?: string | null | undefined }

/** null when the line has something in it; a typed number must be a number. */
export function quickLineProblem(l: QuickLine): string | null {
  const phone = l.phone?.trim() ?? "", name = l.name?.trim() ?? "", company = l.company?.trim() ?? "";
  if (!phone && !name && !company) return "اكتب رقم أو اسم أو شركة";
  if (phone && !normalizePhone(phone)) return "الرقم مش صح";
  return null;
}

/** «من … لـ …» as Cairo days: from the first day's start to the end of the last (either side open). */
export function callsRange(from: string | undefined, to: string | undefined, cal: WorkCalendar = PLACES_CALENDAR): { gte?: Date; lt?: Date } | null {
  if (!from && !to) return null;
  // the next day's own start, not +24 hours: Egypt's daylight-saving days are 23 and 25 hours long
  const next = (d: string) => dayStart(new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10), cal);
  return { ...(from ? { gte: dayStart(from, cal) } : {}), ...(to ? { lt: next(to) } : {}) };
}

/** Who sends a Taken back lead where: the deciders anywhere; a Team Leader only to someone in his team (or himself). */
export const FULL_DRAFT_DECIDERS = ["admin", "ops", "officemgr"] as const;
export function draftTargetProblem(me: { roles: readonly string[]; employeeId: string | null }, target: { kind: "keep" | "rotation" | "telesales" } | { kind: "person"; id: string; teamLeaderId: string | null }): string | null {
  if (me.roles.some((r) => (FULL_DRAFT_DECIDERS as readonly string[]).includes(r)) || !me.roles.includes("tl")) return null;
  if (target.kind === "keep") return null;
  if (target.kind !== "person") return "التيم ليدر بيبعت لسيلز من التيم بتاعه بس";
  return target.id === me.employeeId || (!!me.employeeId && target.teamLeaderId === me.employeeId) ? null : "التيم ليدر بيبعت لسيلز من التيم بتاعه بس";
}
