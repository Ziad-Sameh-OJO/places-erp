import { z } from "zod";
import {
  CONTRACT_CURRENCIES, CONTRACT_KINDS, CONTRACT_LANGUAGES, CONTRACT_STATUSES, type ContractCurrency, type ContractKind, type ContractStatus,
  type InstallmentKind, type InstallmentState, type PlanLine, fromDecimal, rentEndsOn, rentPlan, rentProblem, salePlan, saleProblem,
} from "@places/domain";
import { CalendarDay, Id, Money, Page } from "./common.ts";

const months = (max: number) => z.number().int().min(0).max(max);
const text = (max: number) => z.string().trim().max(max, "الكلام طويل").optional();

/** «بيانات الطرف الأول / التاني» (client 29/11): every field optional. */
export const ContractParty = z.object({
  company: text(200), representative: text(200), register: text(50),
  nationalId: z.string().trim().regex(/^\d{14}$/, "الرقم القومي 14 رقم").or(z.literal("")).optional(),
  email: z.string().trim().email("الإيميل مش صحيح").or(z.literal("")).optional(),
});
export type ContractParty = z.infer<typeof ContractParty>;

/** «من سنة X لسنة Y: Z%» (client 29/11). */
const Escalation = z.object({ from: z.number().int().min(1).max(50), to: z.number().int().min(1).max(50), percent: z.number().min(0, "الزيادة السنوية بين 0 و 100%").max(100, "الزيادة السنوية بين 0 و 100%") });

/** A rent request (client 29/11): every number typed by hand; the table is generated from them. */
export const RentTerms = z.object({
  kind: z.literal("rent"),
  signedOn: CalendarDay, startsOn: CalendarDay,
  years: months(50), months: months(11),
  monthlyRent: Money,
  everyMonths: z.number().int().min(1).max(24).default(1),
  advanceMonths: months(600).default(0),
  depositMonths: months(24).default(0),
  escalations: z.array(Escalation).max(20).default([]),
});
/** A sale request: «نفس البيانات بس للبيع» — RECA's proposal for the client to confirm. */
export const SaleTerms = z.object({
  kind: z.literal("sale"),
  signedOn: CalendarDay, deliveryOn: CalendarDay.optional(),
  price: Money,
  cash: z.boolean().default(false),
  downPayment: Money.default("0"),
  count: months(120).default(1),
  everyMonths: z.number().int().min(1).max(24).default(1),
});
export const ContractTerms = z.discriminatedUnion("kind", [RentTerms, SaleTerms]);
export type ContractTerms = z.infer<typeof ContractTerms>;

/** What a request holds besides the deal (also what an edit sends, and a contract type's request in «المستندات»). */
export const ContractRequestData = z.object({
  language: z.enum(CONTRACT_LANGUAGES),
  currency: z.enum(CONTRACT_CURRENCIES),
  address: text(300),
  space: z.number().positive("المساحة أكبر من صفر").max(10_000_000).optional(),
  first: ContractParty.optional(),
  second: ContractParty.optional(),
  terms: ContractTerms,
  /** PDF or images (السجل التجاري، بطاقة الممثل، عقد الملكية…): finished uploads (0.9) */
  attachments: z.array(Id).max(10).optional(),
});

export type ContractRequestData = z.infer<typeof ContractRequestData>;

/** «عقد جديد» (client 29/11): the salesperson asks for the contract of their Done Deal; Operations writes it. */
export const RequestContract = ContractRequestData.extend({ dealId: Id });
export type RequestContract = z.infer<typeof RequestContract>;
/** Fixing a request's data: the whole of it while it's a request; after the upload, money stays with «تغيير قيمة العقد» (2.2). */
export const EditContract = ContractRequestData.extend({ terms: ContractTerms.optional(), currency: z.enum(CONTRACT_CURRENCIES).optional() });
export type EditContract = z.infer<typeof EditContract>;
/** «ارفع العقد»: the written contract, a finished PDF upload. */
export const UploadContract = z.object({ fileId: Id });
export type UploadContract = z.infer<typeof UploadContract>;

/**
 * The table a request makes, with the contract's first and last day — or what's wrong with it (Arabic). Shared so the
 * form previews exactly what the API will save. A sale «ends» on its last installment (or the delivery, if later).
 */
export function requestPlan(t: ContractTerms): { problem: string } | { plan: PlanLine[]; startsOn: string; endsOn: string } {
  if (t.kind === "rent") {
    const r = { ...t, months: t.years * 12 + t.months, monthlyRent: fromDecimal(t.monthlyRent) };
    const problem = rentProblem(r);
    return problem ? { problem } : { plan: rentPlan(r), startsOn: t.startsOn, endsOn: rentEndsOn(t.startsOn, r.months) };
  }
  const s = { ...t, price: fromDecimal(t.price), downPayment: fromDecimal(t.downPayment) };
  const problem = saleProblem(s);
  if (problem) return { problem };
  const plan = salePlan(s), last = plan.at(-1)!.dueOn;
  return { plan, startsOn: t.signedOn, endsOn: t.deliveryOn && t.deliveryOn > last ? t.deliveryOn : last };
}

export const ContractFilters = Page.extend({
  q: z.string().trim().max(80).optional(),
  status: z.enum(CONTRACT_STATUSES).optional(),
  kind: z.enum(CONTRACT_KINDS).optional(),
  /** «قرّبت تخلص»: active with 90 days or less left */
  ending: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
});
export type ContractFilters = z.infer<typeof ContractFilters>;

export interface ContractRow {
  id: string; code: string; dealId: string; dealCode: string; client: string; unitCode: string;
  startsOn: string; endsOn: string; value: string; escalation: number; status: ContractStatus;
  endingSoon: boolean; daysLeft: number; paid: string;
  kind: ContractKind; currency: ContractCurrency;
}
/**
 * A payment on an installment and its receipt number (C-501-1 = installment 1 of C-501, like the demo; /2 for a second
 * payment). A dollar one keeps the day's rate and what came in, in pounds (client 29/11).
 */
export interface PaymentRow { id: string; amount: string; paidOn: string; receiptNo: string; rate: string | null; amountEgp: string | null }
/** On a request the table is the preview of what the upload will create: no ids, nothing paid. */
export interface InstallmentRow { id: string; dueOn: string; amount: string; paid: string; state: InstallmentState; kind: InstallmentKind; payments: PaymentRow[] }

/**
 * «سجّل دفعة» (M-11 2.1 step 4): Finance records what the client paid on an installment; part of it is allowed (2.3).
 * A dollar installment asks for the day's rate (client 29/11).
 */
export const RecordPayment = z.object({
  amount: Money, paidOn: CalendarDay.optional(),
  rate: z.string().regex(/^\d{1,6}(\.\d{1,4})?$/, "سعر الصرف رقم، ولحد 4 أرقام بعد العلامة").optional(),
});
export type RecordPayment = z.infer<typeof RecordPayment>;

/** «تقرير التحصيل» for a month: what fell due, what was collected (by payment), and the Aging now. */
export interface CollectionReport {
  /** `due` in pounds, `dueUsd` the dollar contracts' (never added together, client 29/11); `collected` in pounds */
  month: string; due: string; dueUsd: string; collected: string; aging: [string, string, string, string];
  /** `amount` in the contract's currency; `amountEgp` what came in, in pounds (a dollar payment at its rate) */
  items: Array<{ contractId: string; code: string; client: string; unitCode: string; dueOn: string; paidOn: string; amount: string; currency: ContractCurrency; amountEgp: string; receiptNo: string; paymentId: string }>;
}
export interface ContractDetail extends ContractRow {
  nextYearValue: string; file: { id: string; name: string } | null; installments: InstallmentRow[]; createdAt: string;
  endedOn: string | null; endReason: string | null; penalty: string | null;
  /** a value change waiting for management (M-11 2.2) */
  pending: { value: string; reason: string; by: string | null; at: string; mine: boolean } | null;
  /** the request (client 29/11); null on a contract uploaded before requests */
  language: string; signedOn: string | null; address: string | null; space: number | null;
  first: ContractParty; second: ContractParty; terms: ContractTerms | null;
  /** «فترة السماح» from signing to the rent's start */
  grace: { months: number; days: number } | null;
  /** «التأمين»: held, refunded at the end, not part of the value */
  deposit: string;
  attachments: Array<{ id: string; name: string; mime: string }>;
  requestedBy: string | null; activatedAt: string | null;
}

/** The calendar (M-11 5.3): one month "YYYY-MM". */
export const ContractMonth = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "الشهر لازم يبقى YYYY-MM") });
export type ContractMonth = z.infer<typeof ContractMonth>;
export interface CalendarItem { contractId: string; code: string; client: string; kind: "installment" | "end"; amount: string | null; currency: ContractCurrency; state: InstallmentState | null }
export interface ContractCalendar { month: string; byDay: Record<string, CalendarItem[]> }
/** The demo's tiles, the renewals card and the Aging card (M-11 5.1 · 6.1), in the caller's scope. */
export interface ContractSummary {
  active: number; endingSoon: number; late: { count: number; amount: string }; paid: string;
  aging: [string, string, string, string]; renewals: ContractRow[];
  /** the money above is in pounds; the dollar contracts' is here (client 29/11: never added to pounds), null when there's none */
  usd: { late: string; paid: string; aging: [string, string, string, string] } | null;
}
/** «عقد جديد»: the caller's approved deals that have no contract yet. */
export interface ContractForm { deals: Array<{ id: string; code: string; company: string; unitCode: string; type: string; space: number; location: string }> }

/** M-11 2.3 «فسخ العقد»: the reason and the penalty (0 when there's none). */
export const TerminateContract = z.object({
  reason: z.string().trim().min(2, "اكتب سبب الفسخ").max(500, "السبب طويل"),
  penalty: Money.refine((m) => !m.startsWith("-"), "الغرامة مايبقاش بالسالب").default("0"),
});
export type TerminateContract = z.infer<typeof TerminateContract>;

/** M-11 2.2: a new value after signing, waiting for management's approval. */
export const ProposeValue = z.object({ value: Money, reason: z.string().trim().min(2, "اكتب سبب التغيير").max(500, "السبب طويل") });
export type ProposeValue = z.infer<typeof ProposeValue>;
export const DecideValue = z.object({ decision: z.enum(["approve", "reject"]) });
export type DecideValue = z.infer<typeof DecideValue>;
