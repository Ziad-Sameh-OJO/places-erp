/**
 * M-11 · the contract of a Done Deal and its installment table (2.1, 3.2, 3.3). The client approved the module's flow
 * with demo design-2 (4 Nov meeting); its numbers (90-day window, value ÷ count) are RECA TECH's proposal in the
 * requirements. Days are calendar days "YYYY-MM-DD"; money is piasters.
 */
import { type Piasters, allocate, fromDecimal, percentOf } from "./money.ts";
import { usdInPounds } from "./ledger.ts";

/** «طلب جديد» (client 29/11): asked by the salesperson, waiting for Operations to upload the written contract. */
export const CONTRACT_STATUSES = ["Requested", "Active", "Renewed", "Ended", "Terminated"] as const;
export type ContractStatus = (typeof CONTRACT_STATUSES)[number];
/** M-11 3.3 «قرّب يخلص»: 90 days or less left (2.4: the first renewal alert). */
export const RENEWAL_WINDOW_DAYS = 90;

export interface InstallmentLine { readonly dueOn: string; readonly amount: Piasters }

const DAY_MS = 86_400_000;
const toDay = (d: Date): string => d.toISOString().slice(0, 10);
const utc = (day: string): Date => new Date(`${day}T00:00:00Z`);

/** The same day n months later; the 31st becomes the month's last day (Jan 31 + 1 month = Feb 28). */
export function addMonths(day: string, n: number): string {
  const d = utc(day);
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), last));
  return toDay(target);
}

export const daysBetween = (from: string, to: string): number => Math.round((utc(to).getTime() - utc(from).getTime()) / DAY_MS);

/**
 * M-11 3.2: installment = value ÷ number of installments, one every `everyMonths` months from the start. Split to the
 * piaster so the table always adds back up to the value (100,000 in 3 → 33,333.34 + 33,333.33 + 33,333.33).
 */
export function installmentPlan(value: Piasters, startsOn: string, count: number, everyMonths: number): InstallmentLine[] {
  return allocate(value, count).map((amount, k) => ({ dueOn: addMonths(startsOn, k * everyMonths), amount }));
}

// ───────────── «طلب عقد» (client 29/11, Nancy): the salesperson asks, Operations writes and uploads it ─────────────

export const CONTRACT_KINDS = ["rent", "sale"] as const;
export type ContractKind = (typeof CONTRACT_KINDS)[number];
/** «عربي» or «عربي / إنجليزي»: the language Operations writes the contract in. */
export const CONTRACT_LANGUAGES = ["ar", "ar-en"] as const;
/** Dollar contracts are paid in pounds at the rate entered on the collection day (client 29/11). */
export const CONTRACT_CURRENCIES = ["EGP", "USD"] as const;
export type ContractCurrency = (typeof CONTRACT_CURRENCIES)[number];
/**
 * A table line: a regular installment, the rent paid in advance («المقدم»), the deposit («التأمين»: collected, held
 * and refunded at the end, never rent), or a sale's down payment.
 */
export const INSTALLMENT_KINDS = ["installment", "advance", "deposit", "down"] as const;
export type InstallmentKind = (typeof INSTALLMENT_KINDS)[number];
export interface PlanLine extends InstallmentLine { readonly kind: InstallmentKind }

/** «الزيادة السنوية من سنة X لسنة Y: Z%» (client 29/11); a year no range covers goes up 0%. */
export interface EscalationRange { readonly from: number; readonly to: number; readonly percent: number }
export interface RentTerms {
  readonly signedOn: string;
  readonly startsOn: string;
  /** «مدة العقد» in months (years × 12 + months) */
  readonly months: number;
  readonly monthlyRent: Piasters;
  /** «الدفع كل كام شهر» (default 1) */
  readonly everyMonths: number;
  /** «المقدم»: the first n months of rent, due at signing */
  readonly advanceMonths: number;
  /** «التأمين»: n × the monthly rent, due at signing and refunded at the end */
  readonly depositMonths: number;
  readonly escalations: readonly EscalationRange[];
}
export interface SaleTerms {
  readonly signedOn: string;
  readonly price: Piasters;
  /** «كاش»: one payment of the whole price at signing */
  readonly cash: boolean;
  readonly downPayment: Piasters;
  readonly count: number;
  readonly everyMonths: number;
}

const addDays = (day: string, n: number): string => toDay(new Date(utc(day).getTime() + n * DAY_MS));
const yearsOf = (months: number) => Math.ceil(months / 12);

/** The rent's last day: «مدة العقد» from its start (1/3/2027 + 7 years → 28/2/2034). */
export const rentEndsOn = (startsOn: string, months: number): string => addDays(addMonths(startsOn, months), -1);

/** «فترة السماح»: whole months and the days left over from signing to the rent's start (1/1 → 1/3 = 2 months 0 days). */
export function gracePeriod(signedOn: string, startsOn: string): { months: number; days: number } {
  let months = 0;
  while (addMonths(signedOn, months + 1) <= startsOn) months++;
  return { months, days: daysBetween(addMonths(signedOn, months), startsOn) };
}

/** What's wrong with a rent request (Arabic, shown as is), or null. */
export function rentProblem(t: RentTerms): string | null {
  if (t.monthlyRent <= 0) return "القيمة الإيجارية لازم تبقى أكبر من صفر";
  if (t.months < 1) return "مدة العقد شهر على الأقل";
  if (t.startsOn < t.signedOn) return "بداية العقد لازم تبقى يوم الإمضاء أو بعده";
  if (t.everyMonths < 1 || t.everyMonths > t.months) return "الدفع كل كام شهر لازم يبقى جوه مدة العقد";
  if (t.advanceMonths < 0 || t.advanceMonths > t.months) return "شهور المقدم أكتر من مدة العقد";
  if (t.depositMonths < 0) return "شهور التأمين مايبقاش بالسالب";
  const years = yearsOf(t.months);
  for (const r of t.escalations) {
    if (r.percent < 0 || r.percent > 100) return "الزيادة السنوية بين 0 و 100%";
    if (r.from < 2 || r.to < r.from) return "الزيادة بتبدأ من السنة التانية، و«لسنة» مش قبل «من سنة»";
    if (r.to > years) return "سنين الزيادة لازم تبقى جوه مدة العقد";
  }
  const sorted = [...t.escalations].sort((a, b) => a.from - b.from);
  if (sorted.some((r, i) => i > 0 && r.from <= sorted[i - 1]!.to)) return "سنين الزيادة متداخلة";
  return null;
}

/** Each year's monthly rent: the previous year's × (1 + that year's %), compounding (client 29/11: 10,000 → 11,000 → 12,100…). */
export function yearlyRents(t: Pick<RentTerms, "months" | "monthlyRent" | "escalations">): Piasters[] {
  const rents: Piasters[] = [t.monthlyRent];
  for (let y = 2; y <= yearsOf(t.months); y++) {
    const pct = t.escalations.find((r) => y >= r.from && y <= r.to)?.percent ?? 0;
    rents.push(nextYearValue(rents[y - 2]!, pct));
  }
  return rents;
}

/**
 * The rent's table (client 29/11): the advance (the first n months' rent) and the deposit at signing; then one
 * installment every `everyMonths` months from the first month the advance doesn't cover, each the sum of the months it
 * covers at their year's rent. The contract's value is the rent lines' sum — the deposit is kept apart.
 */
export function rentPlan(t: RentTerms): PlanLine[] {
  const rents = yearlyRents(t);
  const sum = (from: number, to: number) => {
    let s = 0;
    for (let m = from; m < to; m++) s += rents[Math.floor(m / 12)]!;
    return s;
  };
  const lines: PlanLine[] = [];
  if (t.advanceMonths > 0) lines.push({ kind: "advance", dueOn: t.signedOn, amount: sum(0, t.advanceMonths) });
  if (t.depositMonths > 0) lines.push({ kind: "deposit", dueOn: t.signedOn, amount: t.depositMonths * t.monthlyRent });
  for (let m = t.advanceMonths; m < t.months; m += t.everyMonths) {
    lines.push({ kind: "installment", dueOn: addMonths(t.startsOn, m), amount: sum(m, Math.min(m + t.everyMonths, t.months)) });
  }
  return lines;
}

/**
 * The renewal lead's budget, «قيمة السنة الجاية» (M-11 3.2 · 7.1). A request's rent: the year after its last one at
 * the ranges' rule — the last year's monthly rent × 12 × (1 + a range covering that year, 0% when none does). A
 * contract from before requests (no terms): its value × (1 + its single yearly increase), as before.
 */
export function renewalBudget(c: { value: Piasters; escalation: number; terms: unknown }): Piasters {
  const t = c.terms as { kind?: unknown; years?: unknown; months?: unknown; monthlyRent?: unknown; escalations?: unknown } | null;
  if (t?.kind !== "rent" || typeof t.years !== "number" || typeof t.months !== "number" || typeof t.monthlyRent !== "string" || !Array.isArray(t.escalations)) {
    return nextYearValue(c.value, c.escalation);
  }
  const months = t.years * 12 + t.months + 12; // one year past the contract
  return yearlyRents({ months, monthlyRent: fromDecimal(t.monthlyRent), escalations: t.escalations as EscalationRange[] }).at(-1)! * 12;
}

/** What's wrong with a sale request (Arabic), or null. */
export function saleProblem(t: SaleTerms): string | null {
  if (t.price <= 0) return "سعر البيع لازم يبقى أكبر من صفر";
  if (t.cash) return null;
  if (t.downPayment < 0 || t.downPayment >= t.price) return "المقدم لازم يبقى أقل من سعر البيع";
  if (t.count < 1 || t.count > 120) return "عدد الأقساط من 1 لـ 120";
  if (t.everyMonths < 1 || t.everyMonths > 24) return "الدفع كل كام شهر من 1 لـ 24";
  return null;
}

/** The sale's table: cash = the price at signing; else the down payment at signing and the rest ÷ count, the first `everyMonths` after signing. */
export function salePlan(t: SaleTerms): PlanLine[] {
  if (t.cash) return [{ kind: "installment", dueOn: t.signedOn, amount: t.price }];
  const down: PlanLine[] = t.downPayment > 0 ? [{ kind: "down", dueOn: t.signedOn, amount: t.downPayment }] : [];
  // each due day counts from the signing day itself: signed on the 29th, a February 28th doesn't drag the later ones to the 28th
  const rest = allocate(t.price - t.downPayment, t.count).map((amount, k) => ({ kind: "installment" as const, dueOn: addMonths(t.signedOn, t.everyMonths * (k + 1)), amount }));
  return [...down, ...rest];
}

/** The contract's value: what the table holds without the deposit (it's held, not rent). */
export const planValue = (plan: readonly PlanLine[]): Piasters => plan.reduce((s, l) => s + (l.kind === "deposit" ? 0 : l.amount), 0);

/**
 * A dollar payment in pounds at the rate entered that day (client 29/11), to the piaster. `rate` is the decimal string
 * as typed (up to 4 places): multiplied as integers like the dollar safe's (170 cents × 47.55 is 8,084, not 8,083).
 */
export const atRate = (amount: Piasters, rate: string): Piasters => usdInPounds(amount, rate);

/** M-11 3.2: next year's rent = this year's × (1 + the yearly increase). */
export const nextYearValue = (value: Piasters, escalationPercent: number): Piasters => value + percentOf(value, escalationPercent);

/** M-11 3.3: an active contract with 90 days or less left shows «قرّب يخلص». */
export const endingSoon = (status: ContractStatus, endsOn: string, today: string): boolean =>
  status === "Active" && daysBetween(today, endsOn) >= 0 && daysBetween(today, endsOn) <= RENEWAL_WINDOW_DAYS;

/** M-11 2.1 step 5 · 2.4: renewal alerts 90, 60 and 30 days before the end. */
export const RENEWAL_ALERT_DAYS = [90, 60, 30] as const;

/**
 * Which renewal alert is due today, if any: the nearest threshold the contract has reached and not been alerted for.
 * Thresholds passed while nobody looked (the worker was down, the contract was uploaded late) are marked too, so the
 * salesperson gets one alert, not three at once. The first alert of a contract also opens the renewal lead (7.1).
 */
export function renewalAlert(endsOn: string, today: string, alerted: readonly number[]): { days: number; mark: number[] } | null {
  const left = daysBetween(today, endsOn);
  if (left < 0) return null;
  const reached = RENEWAL_ALERT_DAYS.filter((d) => left <= d);
  if (!reached.length || reached.every((d) => alerted.includes(d))) return null;
  return { days: Math.min(...reached), mark: [...reached] };
}

export type InstallmentState ="paid" | "partial" | "late" | "due";
/**
 * M-11 6.1 «Aging 30 / 60 / 90»: what is still owed on installments past their day, by how late they are —
 * 0–30 · 31–60 · 61–90 · over 90 days (demo). Arrears = installments due − collected (3.2).
 */
export function agingBuckets(lines: ReadonlyArray<{ dueOn: string; amount: Piasters; paid: Piasters }>, today: string): [Piasters, Piasters, Piasters, Piasters] {
  const out: [Piasters, Piasters, Piasters, Piasters] = [0, 0, 0, 0];
  for (const l of lines) {
    const owed = l.amount - l.paid, late = daysBetween(l.dueOn, today);
    if (owed <= 0 || late <= 0) continue;
    out[late <= 30 ? 0 : late <= 60 ? 1 : late <= 90 ? 2 : 3] += owed;
  }
  return out;
}

/** M-11 2.3: early termination of an active contract records its reason and penalty (0 when there is none). */
export function terminationProblem(status: ContractStatus, reason: string, penalty: Piasters): string | null {
  if (status !== "Active") return "العقد ده مش شغال";
  if (!reason.trim()) return "اكتب سبب الفسخ";
  if (penalty < 0) return "الغرامة مايبقاش بالسالب";
  return null;
}

/** 6.4: an active contract whose last day has passed ends by itself (and its unit is open again, M-11 6.2). */
export const expired = (status: ContractStatus, endsOn: string, today: string): boolean => status === "Active" && endsOn < today;

/**
 * M-11 2.2 · 3.2: a new contract value (approved by management) changes what is still to pay. Paid installments stay
 * as they are; what is left (new value − everything paid) is split again over the installments not fully paid, the
 * same «value ÷ count» rule, each keeping what was already paid on it. Returns the new amounts in order, or a problem.
 */
export function respread(lines: ReadonlyArray<{ amount: Piasters; paid: Piasters }>, newValue: Piasters): { amounts: Piasters[] } | { problem: string } {
  if (newValue <= 0) return { problem: "قيمة العقد لازم تبقى أكبر من صفر" };
  const paid = lines.reduce((s, l) => s + l.paid, 0);
  if (newValue < paid) return { problem: "القيمة الجديدة أقل من اللي اتدفع بالفعل" };
  const open = lines.map((l, i) => (l.paid < l.amount ? i : -1)).filter((i) => i >= 0);
  if (!open.length) return { problem: "مفيش أقساط لسه ماتدفعتش تشيل الفرق" };
  const shares = allocate(newValue - paid, open.length);
  const amounts = lines.map((l) => l.amount);
  open.forEach((i, k) => { amounts[i] = lines[i]!.paid + shares[k]!; });
  if (amounts.some((a, i) => a <= 0 && open.includes(i))) return { problem: "القيمة الجديدة بتخلّي قسط بصفر" };
  return { amounts };
}

/** The demo's chips: paid in full · part of it (M-11 2.3 «Partially Paid») · past its day and unpaid · not due yet. */
export function installmentState(i: { dueOn: string; amount: Piasters; paid: Piasters }, today: string): InstallmentState {
  if (i.paid >= i.amount) return "paid";
  if (i.paid > 0) return "partial";
  return i.dueOn < today ? "late" : "due";
}

/** M-11 2.3 «العميل دفع جزء من القسط»: what's wrong with a payment on an installment (Arabic, shown as is), or null. */
export function paymentProblem(amount: Piasters, owed: Piasters, paidOn: string, today: string): string | null {
  if (owed <= 0) return "القسط ده اتدفع بالكامل";
  if (amount <= 0) return "المبلغ لازم يبقى أكبر من صفر";
  if (amount > owed) return "المبلغ أكبر من الباقي على القسط";
  if (paidOn > today) return "مينفعش تاريخ بعد النهارده";
  return null;
}

/** M-11 2.1 step 3 · 2.4 · 7.1: 3 days before → reminder; past its day → late (sales + Finance); 7 days late → management. */
export type InstallmentAlert = "reminder" | "late" | "escalated";
export const INSTALLMENT_REMINDER_DAYS = 3;
export const INSTALLMENT_ESCALATION_DAYS = 7;

/**
 * The alerts an unpaid installment is due today and hasn't had yet. A missed reminder is dropped once it's late (it
 * would announce a day that passed), but a late alert and an escalation reached together both go: different people.
 * Arrears are «due − collected» whatever the contract's status (3.2), so an ended or terminated contract's unpaid
 * installment still goes late and escalates; only the reminder to collect is for a contract still running.
 */
export function installmentAlerts(dueOn: string, today: string, sent: readonly string[], active = true): InstallmentAlert[] {
  const late = daysBetween(dueOn, today);
  const reached: InstallmentAlert[] = late >= 1
    ? ["late", ...(late >= INSTALLMENT_ESCALATION_DAYS ? ["escalated" as const] : [])]
    : active && -late <= INSTALLMENT_REMINDER_DAYS ? ["reminder"] : [];
  return reached.filter((a) => !sent.includes(a));
}
