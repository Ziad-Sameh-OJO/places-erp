import { z } from "zod";
import { PeriodQuery } from "./period.ts";
import { DEAL_STATUSES, DEAL_TYPES, type DealStatus, type DealType } from "@places/domain";
import { CalendarDay, Id, Money, Page } from "./common.ts";

/** «سجّل صفقة» (M-02 2.1 step 1 · 5): the company, source, location and Seller come from the lead and the unit. */
/**
 * Nancy 14/12 · «مش في الانفنتوري شيت»: the unit the deal closed on isn't in the inventory — the salesperson writes what
 * he knows (the project and the space; the rest optional) and it is added to the inventory right there, for Manar to
 * complete (its PDF stays a draft).
 */
export const DealNewUnit = z.object({
  project: z.string().trim().min(2, "اكتب اسم البروجكت").max(120, "الاسم طويل"),
  space: z.number().int("المساحة رقم صحيح").positive("المساحة لازم تبقى أكبر من صفر"),
  area: z.string().trim().max(80).optional(),
  condition: z.string().trim().max(80).optional(),
  floor: z.string().trim().max(40).optional(),
  ownerName: z.string().trim().max(120).optional(),
  ownerPhone: z.string().trim().max(20).optional(),
  comment: z.string().trim().max(1000).optional(),
});
export type DealNewUnit = z.infer<typeof DealNewUnit>;

export const CreateDeal = z.object({
  leadId: Id,
  /** a unit from the inventory, or `newUnit` (one of the two) */
  unitId: Id.optional(),
  newUnit: DealNewUnit.optional(),
  space: z.number().int("المساحة رقم صحيح").positive("المساحة لازم تبقى أكبر من صفر"),
  type: z.enum(DEAL_TYPES),
  commissionOwner: Money,
  commissionClient: Money,
  /** «حد معاك في الديل Buyer؟» */
  withMe: z.array(Id).max(10).default([]),
}).refine((d) => !!d.unitId !== !!d.newUnit, { path: ["unitId"], message: "اختار الوحدة من الانفنتوري أو اكتب بياناتها" });
export type CreateDeal = z.infer<typeof CreateDeal>;

/** The Office Manager's review (Q9): she may correct any field before approving; a rejection needs its reason. */
export const ReviewDeal = z.object({
  decision: z.enum(["approve", "reject"]),
  reason: z.string().trim().max(1000, "السبب طويل").optional(),
  space: z.number().int("المساحة رقم صحيح").positive("المساحة لازم تبقى أكبر من صفر").optional(),
  type: z.enum(DEAL_TYPES).optional(),
  location: z.string().trim().min(1, "اكتب المبنى / المشروع").max(160).optional(),
  commissionOwner: Money.optional(),
  commissionClient: Money.optional(),
  buyers: z.array(Id).min(1, "اختار سيلز الـ Buyer").max(10).optional(),
  /** client 14/12: the Office Manager decides whether it counts in the target (an Alarm deal starts «no») */
  inTarget: z.boolean().optional(),
});
export type ReviewDeal = z.infer<typeof ReviewDeal>;

/** «note» (M-02 3.1): the Office Manager or Finance — a plain comment (client 2/12: no «التارجت يتحسب بمبلغ» any more). */
export const DealNote = z.object({
  note: z.string().trim().max(1000, "الملاحظة طويلة"),
});
export type DealNote = z.infer<typeof DealNote>;

/** M-02 3.1 «ميعاد تنفيذ الصفقة» (Office Manager): the due date, and/or «اتنفذت» (recorded as today, Cairo). */
export const DealExecution = z.object({
  execDueAt: CalendarDay.optional(),
  executed: z.literal(true).optional(),
}).refine((x) => x.execDueAt || x.executed, "اختار ميعاد التنفيذ");
export type DealExecution = z.infer<typeof DealExecution>;

/** M-02 3.1 «مراجعة أوراق الصفقة (عقد، تفويض، تسجيل)» (Finance): سليمة / فيها خطأ + what's wrong. */
export const DealPapers = z.object({
  ok: z.boolean(),
  note: z.string().trim().max(1000, "الكلام طويل").optional(),
});
export type DealPapers = z.infer<typeof DealPapers>;

/** The sheet (5.9), or one deal of it: a link «/deals?open=…» to a deal outside the loaded period or rows. */
export const DealSheetQuery = PeriodQuery.extend({ id: Id.optional() });
export type DealSheetQuery = z.infer<typeof DealSheetQuery>;

/** «تصدير الصفقات» (M-12: any table exports to Excel): the list as filtered on the screen. */
export const DealExportQuery = z.object({
  q: z.string().trim().max(80).optional(),
  /** «شيت الـ Done Deals»: only the deals on the sheet (approved onwards) */
  sheet: z.enum(["1"]).optional(),
});
export type DealExportQuery = z.infer<typeof DealExportQuery>;

/**
 * «سجّل تحصيل» (5.3, 4 Nov): a receive voucher (9.11) into a safe / bank against the client's account (113…).
 * The first collection also books the whole commission as revenue, so it needs the revenue line (41…).
 */
const Amount = Money.refine((m) => !m.startsWith("-"), "المبلغ مايبقاش بالسالب");
export const CollectDeal = z.object({
  side: z.enum(["owner", "client"]),
  toId: Id,
  amount: Money,
  /** client 2/12: every collection books its revenue (the expected commission is only an estimate) */
  revenueId: Id,
  date: CalendarDay.optional(),
  /** client 2/12: what's taken off it, all optional (typed amounts; the % picked from their lists, 0 = none) */
  vat: Amount.optional(),
  incomeTax: Amount.optional(),
  invoicePurchase: Amount.optional(),
  externalCommission: Amount.optional(),
  charityPct: z.number({ invalid_type_error: "النسبة رقم" }).min(0).max(100).optional(),
  tlPct: z.number({ invalid_type_error: "النسبة رقم" }).min(0).max(100).optional(),
  /** client 14/12 «الصفقة مقفولة بفاتورة؟»: no invoice, Places' own, or one from a company outside */
  invoice: z.enum(["none", "places", "other"], { errorMap: () => ({ message: "اختار الصفقة مقفولة بفاتورة ولا لأ" }) }).optional(),
  /** «فاضل فلوس من الصفقة؟» — asked when a side brought less than expected: لأ (false) or أيوه with the rest and its day */
  more: z.boolean().optional(),
  rest: Amount.optional(),
  restDueOn: CalendarDay.optional(),
});
export type CollectDeal = z.infer<typeof CollectDeal>;
/** 5.15 «تعديل يدوي» (demo deals.js payEdit): the right amount of a recorded collection / TCR, and why (required). */
export const EditCollection = z.object({
  amount: Money,
  reason: z.string().trim().min(1, "اكتب السبب").max(500, "السبب طويل"),
});
export type EditCollection = z.infer<typeof EditCollection>;
/** «الغي الصفقة» (M-02 2.3 (12) · 9.6): the reason is required; its revenue and commission entries are reversed. */
export const CancelDeal = z.object({ reason: z.string().trim().min(1, "اكتب سبب الإلغاء").max(1000, "السبب طويل") });
export type CancelDeal = z.infer<typeof CancelDeal>;
/** A recorded collection: the deal's new status, what's left, its NET, the voucher and entry numbers, and a TCR per salesperson (client 2/12). */
export interface DealCollected { status: DealStatus; collected: string; remaining: string; net: string; move: string; entry: string; tcrs: string[] }
/**
 * «صفقة اتقفلت · حصّل عمولة» (M-02, meeting 4 Nov · demo finance.js financeInbox): approved deals still to collect;
 * `rest` (client 2/12): the remainder Ahmed expects and its day, `due` once the day came.
 */
export interface DealsToCollect { items: Array<{ id: string; code: string; company: string; commission: string; remaining: string; rest: { amount: string; dueOn: string; due: boolean } | null }> }

/** 9.15 «صرف عمولة سيلز»: on one deal and its TCR; without a deal it is a Team Leader's commission (5.8). */
export const PayCommission = z.object({
  employeeId: Id,
  dealId: Id.optional(),
  tcrId: Id.optional(),
  fromId: Id,
  amount: Money,
  date: CalendarDay.optional(),
  memo: z.string().trim().max(500, "البيان طويل").optional(),
});
export type PayCommission = z.infer<typeof PayCommission>;
/** «كشف عمولة» (demo finance.js): each deal with his part, what's due and paid, its TCRs; the vouchers paid; amounts as decimal strings. */
export interface CommissionStatement {
  employee: { id: string; name: string };
  /** his 21103 balance (deals + TL commission − paid) */
  balance: string;
  /** the balance outside the deals' dues: a Team Leader's commission, paid without a deal */
  tlDue: string;
  deals: Array<{
    dealId: string; code: string; company: string; unitCode: string; placesCommission: string; status: DealStatus; state: string;
    shares: Array<{ side: "buyer" | "seller"; schemePercent: number; share: string }>; commission: string; paid: string; due: string;
    tcrs: Array<{ id: string; code: string; amount: string; side: "owner" | "client"; signed: boolean }>;
    /** client 2/12 «جاية منين»: each collection on the deal (date YYYY-MM-DD, amount) */
    collections: Array<{ date: string; amount: string }>;
  }>;
  /**
   * client 2/12: a Team Leader's commission stands on the team's month (5.8), not a deal — each month posted to his 21103
   * account with its basis (team goal vs achieved, the tier, each member's collections); `paid` = his payouts without a deal.
   * null when nothing was ever posted to him as a TL.
   */
  tl: {
    posted: string; paid: string; due: string;
    months: Array<{
      month: string; posted: string;
      basis: { goal: string; achieved: string; achievedPercent: number; tierPercent: number; base: string; commission: string;
        members: Array<{ name: string; goal: string; achieved: string; share: string }> } | null;
    }>;
  } | null;
  payouts: Array<{ id: string; moveId: string; move: string; date: string; deal: string | null; tcr: string | null; amount: string }>;
}
/** A «صرف عمولة» voucher's basis (client 2/12): who it paid, on which deal (null = TL), and his statement as of today. */
export interface CommissionVoucher { moveId: string; dealId: string | null; amount: string; statement: CommissionStatement }
/** One line of «صرف عمولة سيلز»'s picker: a salesperson / TL with their 21103 account and its balance. */
export interface CommissionPerson { employeeId: string; name: string; code: string; balance: string }
export interface CommissionPaid { moveId: string; move: string; entry: string; due: string; signed: boolean | null }

/** 4.9: marketing attaches the client's logo (a finished upload, 0.9). */
/** Q26: what marketing may see of a Done Deal — location, space, company, type and the Buyer, nothing else. */
export interface MarketingDeal { id: string; code: string; buyer: string; company: string; type: DealType; space: number; location: string }

export const DealFilters = Page.extend({
  q: z.string().trim().max(80).optional(),
  status: z.enum(DEAL_STATUSES as [DealStatus, ...DealStatus[]]).optional(),
  ...PeriodQuery.shape, // 14.12: the deals closed in that quarter
});
export type DealFilters = z.infer<typeof DealFilters>;

export const DealUnitQuery = z.object({ q: z.string().trim().max(60).optional() });
export type DealUnitQuery = z.infer<typeof DealUnitQuery>;

export interface DealPerson { id: string; name: string }
export interface DealRow {
  id: string; code: string; company: string; unitCode: string; location: string; space: number; type: DealType;
  status: DealStatus; commissionOwner: string; commissionClient: string;
  buyers: DealPerson[]; sellers: Array<DealPerson & { approved: boolean }>;
  /** client 14/12: «Company» or «Not in inventory sheet» on the Seller side (no Seller; the Buyers take the whole commission) */
  sellerSide: "company" | "outside" | null;
  closedAt: string; offTarget: boolean; note: string | null; targetBase: string | null;
  /** client 14/12: closed while the lead was in the Taken back */
  fromTakenBack: boolean;
  /** M-02 3.2 «Date»: the month of the deal's first collection (YYYY-MM), and its TCR codes («tcr»). */
  month: string | null; tcrs: string[];
  /** M-02 3.1 · KPI 2202: execution due / done (YYYY-MM-DD), and Finance's check of the papers (null = not reviewed yet). */
  execDueAt: string | null; executedAt: string | null; papersOk: boolean | null; papersNote: string | null;
}
/**
 * 5.12 · client 2/12: a TCR — one per salesperson per collection (`employee`), with only his share of the NET, his % and
 * his commission; the ones made before (one per collection, `employee` null) list every salesperson. `paymentId` = its collection.
 */
export interface DealTcr {
  id: string; code: string; paymentId: string; date: string; side: "owner" | "client"; amount: string;
  employee: DealPerson | null; share: string | null; pct: number | null; commission: string | null;
  /** 5.15 «اتعدّل يدوي»: the amount before the last manual correction, and why */
  edited: { from: string; reason: string } | null;
  signatures: Array<DealPerson & { side: "buyer" | "seller"; signedAt: string | null }>;
}
/**
 * client 2/12: one collection with what was taken off it (finance only: null for anyone else, who sees only his TCR) and
 * Ahmed's answer to «فاضل فلوس من الصفقة؟».
 */
export interface DealCollection {
  id: string; date: string; side: "owner" | "client"; amount: string; closes: boolean; rest: string | null; restDueOn: string | null;
  /** client 14/12: closed on an invoice? null = recorded before the question */
  invoice: "none" | "places" | "other" | null;
  money: { net: string; vat: string; incomeTax: string; invoicePurchase: string; externalCommission: string; ops: string; officeManager: string; officeManagerPct: number; tl: string; tlPct: number; charity: string; charityPct: number } | null;
}
export interface DealDetail extends Omit<DealRow, "tcrs"> {
  leadId: string | null; leadCode: string | null; source: string; unitId: string;
  reviewNote: string | null; reviewedBy: string | null; reviewedAt: string | null; createdAt: string;
  /** the TCRs the caller may see: a salesperson only his own (client 2/12) */
  tcrs: DealTcr[];
  collections: DealCollection[];
  /** client 2/12: the salespeople on the deal whose commission % isn't set yet (HR ← the employee ← «نسبة العمولة»), for finance */
  noPct: DealPerson[];
}
/** What «سجّل صفقة» offers: the caller's leads (with their company) and the salespeople for «حد معاك». */
export interface DealForm {
  /** `draft`: pulled to the Draft from its salesperson (`from` = their name when it isn't the caller's own lead). */
  leads: Array<{ id: string; code: string; name: string; company: string | null; draft: { from: string | null } | null }>;
  salespeople: DealPerson[];
}
export interface DealUnit { id: string; code: string; project: string; space: number; type: DealType; agent: DealPerson | null }

/** 9.10 · «Cost Center» (M-07 Q40): each collected deal with its campaign's share per Qualified lead; filters as the requirements list them. */
export const CostCenterFilters = z.object({
  salesId: Id.optional(),
  channel: z.string().trim().max(60).optional(),
  campaignId: Id.optional(),
  area: z.string().trim().max(80).optional(),
  from: CalendarDay.optional(),
  to: CalendarDay.optional(),
});
export type CostCenterFilters = z.infer<typeof CostCenterFilters>;
export interface CostCenterRow {
  id: string; code: string; channel: string; campaign: string | null; sales: string[]; area: string | null;
  revenue: string; marketing: string; commission: string; net: string;
}
export interface CostCenterView {
  rows: CostCenterRow[];
  byChannel: Array<{ channel: string; revenue: string; marketing: string }>;
  options: { sales: DealPerson[]; campaigns: DealPerson[] };
}

/**
 * client 2/12 «عايزين مكان ريبورتات للـ TCRs اللي طلعت» (finance ← «الـ TCRs»): every TCR issued, by the day it was made
 * (Cairo days), its salesperson, the deal, whether everyone signed, and what was paid of its commission.
 */
export const TcrFilters = z.object({
  from: CalendarDay.optional(),
  to: CalendarDay.optional(),
  salesId: Id.optional(),
  q: z.string().trim().max(80).optional(),
  signed: z.enum(["all", "waiting"]).optional(),
  paid: z.enum(["paid", "none", "partial"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
});
export type TcrFilters = z.infer<typeof TcrFilters>;
export interface TcrReportRow {
  id: string; code: string; date: string; dealId: string; deal: string; company: string; unit: string; side: "owner" | "client";
  /** his TCR: him alone; one made before 2/12: everyone on that collection */
  people: Array<DealPerson & { signedAt: string | null }>;
  /** the collection the TCR was made on, his share of its NET (summed on an old TCR), his % (null on an old one) */
  amount: string; share: string; pct: number | null; commission: string; paid: string; remaining: string;
  state: "paid" | "none" | "partial";
}
export interface TcrReport {
  items: TcrReportRow[]; total: number; page: number; pageSize: number;
  /** the whole filtered set; `amount` counts each collection once (its TCRs per salesperson share it) */
  totals: { count: number; amount: string; commission: string; paid: string; remaining: string };
  bySales: Array<DealPerson & { count: number; commission: string; remaining: string }>;
  options: { sales: DealPerson[] };
}
