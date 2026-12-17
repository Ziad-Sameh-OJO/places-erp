import { z } from "zod";
import { PeriodQuery } from "./period.ts";
import { CANCEL_REASONS, LEAD_STAGES, PROPERTY_TYPES, leadNeedsPhone, needsCancelReason, needsReferrer } from "@places/domain";
import { CalendarDay, Id, LeadPhone, Money, Page, SortDir } from "./common.ts";

/** A lead is a client or a broker (client meeting 4 Nov · 1.28): brokers have their own tab, same stages. */
export const LeadKind = z.enum(["client", "broker"]);
export type LeadKind = z.infer<typeof LeadKind>;

/** The client's budget is never below zero (Money itself allows negatives for refunds and balances elsewhere). */
const Budget = Money.refine((m) => !m.startsWith("-"), "الـ Budget مايبقاش بالسالب");

/** Messages are shown to the person as they are: Arabic, like the demo. */
export const LeadFields = z.object({
  name: z.string().trim().min(2, "الاسم قصير").max(120, "الاسم طويل"),
  kind: LeadKind.default("client"), // the form's «ده: Client / Broker»
  company: z.string().trim().max(160, "اسم الشركة طويل").optional(),
  companyCategory: z.string().trim().max(80).optional(), // Telesales: «أضيفها لشيت الشركات» under this category (1.20)
  // the same mobile written twice is kept once; none only on a «Safwat Deals» lead (client 2/12, phoneRequired)
  phones: z.array(LeadPhone).max(5, "5 أرقام بالكتير").transform((ps) => [...new Set(ps)]).default([]),
  email: z.string().trim().toLowerCase().email("الإيميل مش صحيح").max(160, "الإيميل طويل").optional(), // client 2/12: the drawer's «إيميل»
  // client 10/12: the client's WhatsApp username («@ahmed» kept as «ahmed»); with it the mobile may come later
  whatsappUsername: z.string().trim().max(80, "اليوزر نيم طويل").transform((u) => u.replace(/^@+/, "")).optional(),
  area: z.string().min(1, "اختار الـ Area"),
  type: z.enum(["Rent", "Resale", "Primary", "Income"]),
  propertyType: z.enum(PROPERTY_TYPES).optional(), // 14.6: Commercial · Residential · Admin office
  space: z.number().int("المساحة رقم صحيح").positive("المساحة لازم تبقى أكبر من صفر").optional(),
  condition: z.string().optional(),
  budget: Budget.optional(), // UpdateLead, LeadBulkFields and the leads import template pick it from here
  // client 17/12: «sqm» = the budget is per m² (the rent or the price per metre); none = the total
  budgetUnit: z.enum(["total", "sqm"]).optional(),
  // client 17/12, a broker's lead: whose the mobiles are — the broker's own, or the client's he brought direct
  phoneOwner: z.enum(["broker", "client"]).optional(),
  channel: z.string().min(1, "اختار الـ Channel"),
  channelType: z.string().trim().max(80).optional(), // «نوع الـ Channel»: one of the channel's types in the settings (22 Nov)
  referrerName: z.string().trim().max(120, "اسم الـ Referral طويل").optional(), // client 17/12: required with the «Referral» channel
  campaignId: Id.optional(),
  assignToId: Id.optional(), // Operations choosing a salesperson by hand (uses up their turn)
  keep: z.boolean().optional(), // Telesales: «يفضل عندي (بكلّمه أنا)» instead of «التوزيع (حسب الـ area)»
  note: z.string().max(2000, "الملاحظة طويلة · 2000 حرف بالكتير").optional(),
});

/** Client 2/12: every lead needs a mobile except a «Safwat Deals» one; client 10/12: or one with a WhatsApp username (domain leadNeedsPhone). */
export const phoneRequired = <T extends { phones: string[]; channel: string }, I>(s: z.ZodType<T, z.ZodTypeDef, I>) =>
  s.refine((l) => l.phones.length > 0 || !leadNeedsPhone(l.channel, (l as { whatsappUsername?: string }).whatsappUsername), { path: ["phones"], message: "اكتب رقم موبايل أو يوزر نيم الواتساب" });

export const CreateLead = phoneRequired(LeadFields)
  .refine((l) => !needsReferrer(l.channel) || !!l.referrerName, { path: ["referrerName"], message: "اكتب اسم الـ Referral" });
export type CreateLead = z.infer<typeof CreateLead>;

/**
 * «تعديل البيانات» (demo leads.js leadEdit): the whole form again; a field left empty is cleared. The mobiles go
 * through the same duplicate check as a new lead (M-01 Q7).
 */
/** Client 17/12: the company category «لسه مانعرفش» — on the lead form and the Companies sheet, outside the settings list. */
export const UNKNOWN_CATEGORY = "Waiting to know";

export const UpdateLead = LeadFields.pick({ name: true, kind: true, company: true, phones: true, email: true, whatsappUsername: true, area: true, type: true, propertyType: true, space: true, condition: true, budget: true, budgetUnit: true, phoneOwner: true, note: true })
  // M-09: a field the person may not change (hidden or read only) isn't in their form; left out, it keeps its value.
  // No mobile is checked against the lead's channel in the service (client 2/12)
  .partial({ phones: true, area: true, type: true });
export type UpdateLead = z.infer<typeof UpdateLead>;

/** Cancellation needs one of the client's reasons (22 Nov) and may carry a comment (`note`); no other stage takes a reason. */
export const ChangeStage = z.object({ stage: z.enum(LEAD_STAGES), note: z.string().trim().max(2000).optional(), reason: z.enum(CANCEL_REASONS).optional() })
  .refine((b) => !needsCancelReason(b.stage) || !!b.reason, { path: ["reason"], message: "اختار سبب الإلغاء" })
  .refine((b) => needsCancelReason(b.stage) || !b.reason, { path: ["reason"], message: "السبب للـ Cancellation بس" });
export type ChangeStage = z.infer<typeof ChangeStage>;

/** Query strings are text: "false" must mean false (z.coerce.boolean() would read any non-empty text as true). */
const QueryBool = z.enum(["true", "false"]).transform((v) => v === "true");

/** The leads table's columns the API sorts by (0.15): Lead, Area, Budget, Channel, Stage (pipeline order), SLA (arrival). */
export const LEAD_SORTS = ["name", "area", "budget", "channel", "stage", "createdAt"] as const;
export type LeadSort = (typeof LEAD_SORTS)[number];

/** 14.6: «a,b,c» in the query string (several salespeople ticked) → the ids, at most 50. */
const IdList = z.string().max(2100).transform((s) => [...new Set(s.split(",").map((x) => x.trim()).filter(Boolean))]).pipe(z.array(Id).max(50));

/** The Activity kinds a person does on a lead: the «الأكشن» filter (client, 22 Nov). */
export const LEAD_ACTIONS = ["call", "stage", "comment", "visit", "meeting", "whatsapp", "assign"] as const;
/** Query numbers are text too: "" = not filtered. */
const QueryInt = z.coerce.number().int().min(0).max(10_000_000);

/**
 * The leads list (M-01 · 14.6 · the client's list of 22 Nov): the toolbar's filters, all ANDed (Meeting + two
 * salespeople…), and the search by name, mobile, company, the company's number or the lead's code.
 */
export const LeadFilters = Page.extend({
  q: z.string().trim().max(80).optional(),
  stage: z.enum(LEAD_STAGES).optional(),
  // client 17/12: «Qualified» pressed — the leads at Interested · Showing · Meeting · Near to Close (domain QUALIFIED_STAGES)
  stageGroup: z.enum(["qualified"]).optional(),
  area: z.string().trim().max(80).optional(), // typed or picked: any part of the area's name
  channel: z.string().optional(),
  channelType: z.string().trim().max(80).optional(), // «نوع الـ Channel» (22 Nov)
  campaignId: Id.optional(),
  assignedToId: IdList.optional(), // one salesperson or several ticked
  teamLeaderId: Id.optional(), // «التيم»: the Team Leader's people and the TL himself
  propertyType: z.enum(PROPERTY_TYPES).optional(), // «Project» on the toolbar (client: Commercial / Residential / Admin office)
  type: z.enum(["Rent", "Resale", "Primary", "Income"]).optional(),
  qualified: QueryBool.optional(), // not on the toolbar any more; the dashboard's links still use it
  company: z.string().trim().max(80).optional(), // any part of the company's name
  spaceMin: QueryInt.optional(), spaceMax: QueryInt.optional(), // m², both ends included
  budgetMin: Money.optional(), budgetMax: Money.optional(),
  duplicated: QueryBool.optional(), // its number came in again (a duplicate arrival on it)
  createdById: Id.optional(), // the user who entered it
  previousOwnerId: Id.optional(), // «Assign from»: it was with this salesperson before and moved on
  wentToId: Id.optional(), // «Assign to»: it went to this salesperson at some point, whether it's still there or moved on
  assignedFrom: CalendarDay.optional(), assignedTo: CalendarDay.optional(), // «Assign date»: when it reached its salesperson
  actionFrom: CalendarDay.optional(), actionTo: CalendarDay.optional(), // «Action date»: someone did something on it then
  action: z.enum(LEAD_ACTIONS).optional(), // «Last action»: what a person did on it (in the action dates when they're set)
  cancelReason: z.enum(CANCEL_REASONS).optional(), // the reason picked with Cancellation (client, 22 Nov)
  // client 10/12: the «Done Deal» tab — a lead at Done Deal leaves the list for this tab, it doesn't vanish
  doneDeal: QueryBool.optional(),
  // the dashboard's Showings / Meetings: a Visit / Meeting held on it in those days (one marked «ما اتعملتش» doesn't count)
  visit: z.enum(["visit", "meeting"]).optional(), visitFrom: CalendarDay.optional(), visitTo: CalendarDay.optional(),
  kind: LeadKind.optional(), // the page's tab: «الليدز» (client) or «البروكرز»
  from: CalendarDay.optional(), // Cairo days, both ends included
  to: CalendarDay.optional(),
  sort: z.enum(LEAD_SORTS).optional(), // 0.15: by a column, across every page
  dir: SortDir.optional(),
}).refine((f) => !f.from || !f.to || f.from <= f.to, { path: ["to"], message: "«لحد» قبل «من»" })
  .refine((f) => !f.assignedFrom || !f.assignedTo || f.assignedFrom <= f.assignedTo, { path: ["assignedTo"], message: "«لحد» قبل «من»" })
  .refine((f) => !f.actionFrom || !f.actionTo || f.actionFrom <= f.actionTo, { path: ["actionTo"], message: "«لحد» قبل «من»" })
  .refine((f) => !f.visitFrom || !f.visitTo || f.visitFrom <= f.visitTo, { path: ["visitTo"], message: "«لحد» قبل «من»" });
export type LeadFilters = z.infer<typeof LeadFilters>;

/** The new-lead form checks the mobiles while they're typed (demo «الرقم ده موجود قبل كده»). */
export const DuplicateCheck = z.object({ phones: z.string().max(200).transform((s) => s.split(",").map((p) => p.replace(/\D/g, "")).filter((p) => /^01[0-25]\d{8}$/.test(p))) });
export type DuplicateCheck = z.infer<typeof DuplicateCheck>;
/** The existing lead's code; its id only when the person may open it (M-01 Q7: only Operations sees both clients). */
export interface DuplicateHit { code: string; leadId: string | null }
export interface DuplicateCheckResult { hit: DuplicateHit | null }

/** What a new lead answers: its code and who it went to («الليد راح لـ …»). */
export interface CreatedLead { id: string; code: string; ownedByTelesales: boolean; assignedTo: { id: string; name: string } | null }

/** A comment or a call result written on the lead's Activity tab (demo: «اكتب كومنت أو نتيجة مكالمة»). */
export const AddComment = z.object({ text: z.string().trim().min(1, "اكتب الكومنت").max(2000, "الكومنت طويل · 2000 حرف بالكتير") });
export type AddComment = z.infer<typeof AddComment>;

/** One row of the leads list: what the table and the Kanban card show, nothing more. */
export interface LeadRow {
  id: string; code: string; name: string; company: string | null; phones: string[]; area: string; type: string; space: number | null; budget: string | null; channel: string;
  /** client 17/12: «sqm» = `budget` is per m²; null = the total. `phoneOwner` (a broker's lead): whose the mobiles are */
  budgetUnit: "sqm" | null; phoneOwner: "broker" | "client" | null;
  /** client 17/12: who referred the client (a «Referral» lead) */
  referrerName: string | null;
  propertyType: string | null; // 14.6: Commercial · Residential · Admin office (older leads: null)
  campaign: { id: string; name: string } | null; stage: string; qualified: boolean; touched: boolean; kind: LeadKind;
  ownedByTelesales: boolean; // demo: «مع Telesales» — she keeps it to call herself, no SLA
  /** client 10/12: the client's WhatsApp username; with no mobile yet the lead shows «ناقصه رقم الموبايل» (hidden with the mobiles, M-09) */
  whatsappUsername: string | null;
  /** the SLA clock while the lead is Fresh and untouched (null otherwise): level, minutes left, % of the way to the pull */
  sla: { level: "ok" | "warn" | "pull"; minutesLeft: number; pct: number } | null;
  assignedTo: { id: string; name: string } | null; assignedAt: string | null; arrivedAt: string; createdAt: string;
}

/** One line of the lead's Activity: what happened, who did it (null = the system) and when. */
export interface LeadActivityRow {
  id: string; kind: string; text: string; by: { id: string; name: string } | null; at: string;
}

/** The lead drawer (M-01): the list row plus the details and the Activity, newest first. */
export interface LeadDetail extends LeadRow {
  condition: string | null; note: string | null;
  email: string | null; // client 2/12: optional; blank when the mobiles are hidden from the person (M-09)
  /** a deal is registered on it already: the drawer's «سجّل الصفقة» hides (demo) */
  hasDeal: boolean;
  post: string | null; // the campaign post it came from (demo «البوست اللي جابه»)
  channelType: string | null; // «نوع الـ Channel» (22 Nov): Instagram → Reel…
  /** 14.4 · «مين دخّل الليد»: the person who entered it (null: imported / the system) */
  createdBy: { id: string; name: string } | null;
  /** the first logged call, and whether it came within 30 minutes of arrival (KPI; null until someone calls) */
  firstCallAt: string | null; firstCallOnTime: boolean | null;
  /** the «Logs» tab is shown only when this is true (the admin, or a role the admin picked · 1.25) */
  canSeeLogs: boolean;
  /** how many lines the Logs tab has (its label shows it, like the demo); null when the person can't see it */
  logCount: number | null;
  noAnswerCount: number; rotation: number; firstActionAt: string | null; activities: LeadActivityRow[];
  /** Telesales sent it as a New Lead and Operations hasn't routed it yet (1.17): «مستني قرار الأوبريشن» */
  newLeadPending: boolean;
  /** «الزيارات» (1.9): every Visit / Meeting, newest time first */
  visits: VisitRow[];
  /** 1.33 · «ملاحظة الـ Team Leader»: what he needs on this lead, and whether this person may write it */
  tlNote: { text: string; by: string | null; at: string } | null;
  canWriteTlNote: boolean;
  /** 14.7: «اسحب الليد وحوّله» shown: Operations, the Sales Director, the admin, and the Team Leader (inside his team) */
  canTransfer: boolean;
}

/** A unit as the Visit form lists it (demo: «U-101 · المشروع · 120 م»). */
export interface VisitUnit { id: string; code: string; project: string; space: number }
/** One Visit / Meeting: null outcome = not marked yet; `due` = its time came and nobody marked it (the Alarm). */
export interface VisitRow {
  id: string; kind: "Visit" | "Meeting"; at: string; extra: string | null; outcome: "done" | "not_done" | null; due: boolean; units: VisitUnit[];
  /** 1.24 «اتأجلت»: null = never asked; `canDecide` = the caller is whom the lead rules name to approve */
  postpone: { status: "pending" | "approved" | "rejected"; reason: string; canDecide: boolean } | null;
}
/** «اتأجلت» (1.24): the reason is a must. */
export const VisitPostpone = z.object({ reason: z.string({ required_error: "اكتب سبب التأجيل" }).trim().min(3, "اكتب سبب التأجيل").max(300) });
export type VisitPostpone = z.infer<typeof VisitPostpone>;
/** «وافق على التأجيل» / «ارفض». */
export const PostponeDecision = z.object({ approve: z.boolean({ required_error: "وافق أو ارفض", invalid_type_error: "وافق أو ارفض" }) });
export type PostponeDecision = z.infer<typeof PostponeDecision>;

/** «ترتيب الروتيشن النهارده» (1.23): who comes first today, and what put them there (fingerprint or Visit time). */
export interface RotationView { day: string; manual: boolean; people: { id: string; name: string; start: string | null; visit: string | null }[] }
/** The order by hand, for today only. */
export const RotationOrder = z.object({ ids: z.array(z.string().min(1).max(40)).min(1).max(200) });
export type RotationOrder = z.infer<typeof RotationOrder>;

/** «Visit / Meeting جديدة» and «تعديل الميعاد» (demo form, M-01 3.3): the kind, the time, units from the inventory, spaces not in the sheet. */
export const VisitInput = z.object({
  kind: z.enum(["Visit", "Meeting"], { required_error: "اختار النوع", invalid_type_error: "اختار النوع" }),
  at: z.string({ required_error: "اختار الميعاد" }).datetime({ offset: true, message: "اختار الميعاد" }),
  unitIds: z.array(z.string().min(1).max(40)).max(30, "30 وحدة بالكتير").default([]).transform((u) => [...new Set(u)]),
  extra: z.string().trim().max(300, "300 حرف بالكتير").optional().transform((s) => s || undefined),
});
export type VisitInput = z.infer<typeof VisitInput>;

/** «Done» or «معملتهاش». */
export const VisitOutcome = z.object({ outcome: z.enum(["done", "not_done"], { required_error: "اختار", invalid_type_error: "اختار" }) });
export type VisitOutcome = z.infer<typeof VisitOutcome>;

/**
 * The Visit form's unit search: by code, project or space (4 Nov demo meeting); 14.11's manual pick also by the
 * building number and a space range («من 50 لـ 100 م»).
 */
export const VisitUnitQuery = z.object({
  q: z.string().trim().max(80).optional(),
  spaceMin: z.coerce.number().int().min(0).max(1_000_000).optional(),
  spaceMax: z.coerce.number().int().min(0).max(1_000_000).optional(),
}).refine((f) => f.spaceMin == null || f.spaceMax == null || f.spaceMin <= f.spaceMax, { path: ["spaceMax"], message: "«لحد» أقل من «من»" });
export type VisitUnitQuery = z.infer<typeof VisitUnitQuery>;

/** Operations' decision on a duplicate: per field, «old» (default) keeps what the lead has, «new» takes the entry's. */
const Side = z.enum(["old", "new"]).default("old");
export const DuplicateDecision = z.object({ name: Side, area: Side, type: Side, space: Side, budget: Side, channel: Side });
export type DuplicateDecision = z.infer<typeof DuplicateDecision>;

/** One side of the comparison table. */
export interface LeadSide {
  name: string; company: string | null; phones: string[]; area: string; type: string; space: number | null; budget: string | null;
  channel: string; campaign: { id: string; name: string } | null;
}
/** A duplicate waiting for Operations: who entered it, when, and both sides. */
export interface DuplicateRow {
  id: string; at: string; by: { id: string; name: string };
  lead: LeadSide & { id: string; code: string; assignedTo: { id: string; name: string } | null };
  entry: LeadSide;
}

/** The tiles follow the tab: clients or brokers. */
export const SummaryQuery = z.object({ kind: LeadKind.default("client"), ...PeriodQuery.shape, /** client 2/12 «Safwat Deals» tab: that channel, both kinds */ channel: z.string().trim().max(80).optional() });
export type SummaryQuery = z.infer<typeof SummaryQuery>;
/** Each tab's count under the current filters (they stay when moving between tabs · 1.28). */
export interface LeadTabCounts { client: number; broker: number; safwat: number; doneDeal: number } // doneDeal: the «Done Deal» tab (client 10/12) // safwat: the «Safwat Deals» tab (client 2/12)

/** The KPI tiles and the saved views' counts, over the caller's whole scope (not the current filters). */
export interface LeadSummary {
  total: number; fresh: number; qualified: number; noAnswer: number; interested: number;
  /** 14.5 · the stage tabs' counts, by stage name (a stage with no lead is left out) */
  stages: Record<string, number>;
  /** leads that came in the last 7 days and the 7 before, for «مقارنة بالأسبوع اللي فات» */
  thisWeek: number; lastWeek: number;
  /** an official holiday today: the SLA runs on wall-clock hours (the note under the list says so) */
  /** today is an official holiday; the SLA times (minutes) from «قواعد الليدز» (1.29), and whether that rule is on */
  holidayMode: boolean; slaRules: { warnAfter: number; pullAfter: number; holidayWarnAfter: number; holidayPullAfter: number }; slaOn: boolean;
  /** «قواعد الليدز ← No Answer»: how long it stays, how often the Alarm comes (the «بعتله واتساب؟» note, 1.18) */
  noAnswerRules: { hours: number; remindH: number };
  /** leads waiting in the Draft tab (1.26), or null when this person isn't one «مين يشوف الـ Draft» names */
  drafts: number | null;
  /** «قواعد الليدز ← Draft»: the idle days, and on Hold (the Draft tab's note) */
  draftRules: { days: number; holdDays: number };
  /** the Draft Admin (1.27) for the people «قواعد الليدز» names: all waiting, still undecided, and today's (the Alarm); else null */
  draftAdmin: { total: number; waiting: number; today: number } | null;
}

/** One line of a lead's «Logs» tab: recorded automatically, a person's comment, or an audit entry (1.25). */
export interface LeadLogRow {
  id: string; source: "auto" | "comment" | "audit"; text: string; by: { id: string; name: string } | null; at: string;
}

/** The person's own call count against their KPI (demo «مكالماتك النهارده: … من 100»); no goal for other roles. */
export interface MyCalls {
  goal: { period: "day" | "week"; target: number } | null;
  /** the calls logged on leads in the period */
  count: number;
  /** Telesales (client, 11 Nov): today's total she wrote (null = not yet), whether she entered a «By Telesales» lead
   *  today, and what today counts in the KPI (domain dayCalls) */
  today?: { entered: number | null; telesalesLead: boolean; counts: number };
}

/** Telesales writes her day's total calls (today, or a past day of the last week she forgot). */
export const DailyCallsInput = z.object({
  count: z.number({ invalid_type_error: "اكتب عدد المكالمات" }).int("عدد صحيح").min(0, "مش أقل من صفر").max(2000, "رقم كبير أوي"),
  day: CalendarDay.optional(),
});
export type DailyCallsInput = z.infer<typeof DailyCallsInput>;

/** The Kanban: every stage with its real count under the filters, and its newest cards (the demo shows 30 per lane). */
export interface LeadBoard { lanes: { stage: string; total: number; items: LeadRow[] }[] }

/** The filters' choices that aren't settings lists: campaigns, and the salespeople inside the caller's scope. */
export interface LeadOptions {
  campaigns: { id: string; name: string; channel: string }[];
  salespeople: { id: string; name: string }[];
  /** 14.6 · «التيم»: the Team Leaders a person may filter by (inside their scope; none for sales) */
  teamLeaders: { id: string; name: string }[];
  /** «Created by»: the users who entered leads the person can see */
  creators: { id: string; name: string }[];
  /** «اسحب الليد وحوّله» (1.14): the salespeople a lead can be handed to; empty for whoever may not */
  assignable: { id: string; name: string }[];
}

/** «مين يشوف الـ Logs» (demo: a card in the lead's Logs tab, for whoever manages access): the roles besides the admin. */
/** 1.33 · «ملاحظة الـ Team Leader على الليد»: empty clears it. */
export const TlNoteInput = z.object({ note: z.string({ invalid_type_error: "اكتب الملاحظة" }).trim().max(500, "الملاحظة طويلة") });
export type TlNoteInput = z.infer<typeof TlNoteInput>;
export const LogRoles = z.object({ roles: z.array(z.string().trim().min(1).max(40)).max(30).transform((r) => [...new Set(r)]) });
export type LogRoles = z.infer<typeof LogRoles>;

/** One tick in «إعدادات توزيع المناطق» (1.12): this salesperson covers this area, or no longer does. */
export const RoutingCell = z.object({
  area: z.string({ required_error: "اختار الـ Area" }).trim().min(1, "اختار الـ Area").max(80),
  employeeId: z.string({ required_error: "اختار السيلز" }).min(1, "اختار السيلز").max(40),
  on: z.boolean({ required_error: "اه أو لا", invalid_type_error: "اه أو لا" }),
});
export type RoutingCell = z.infer<typeof RoutingCell>;
/** The routing table: the active areas (M-13 lists), the salespeople, and who covers each area in rotation order. */
export interface RoutingView { areas: string[]; salespeople: { id: string; name: string }[]; routing: Record<string, string[]>
  /** client 17/12: who works sale leads only or rent only (someone missing works both) */
  lines: Record<string, "sale" | "rent"> }
/** Client 17/12: a salesperson's line — «sale» only, «rent» only, or «both». */
export const SalesLineInput = z.object({
  employeeId: z.string({ required_error: "اختار السيلز" }).min(1, "اختار السيلز").max(40),
  line: z.enum(["sale", "rent", "both"], { errorMap: () => ({ message: "اختار بيع أو إيجار أو الاتنين" }) }),
});
export type SalesLineInput = z.infer<typeof SalesLineInput>;

/** 1.30 · «بتروح لـ: …» under the new-lead form's Area: who covers it today, in rotation order (empty: Operations). */
export const AreaRouteQuery = z.object({ area: z.string().trim().min(1, "اختار الـ Area").max(80), type: z.enum(["Rent", "Resale", "Primary", "Income"]).optional() });
export type AreaRouteQuery = z.infer<typeof AreaRouteQuery>;
export interface AreaRoute { salespeople: { id: string; name: string }[] }

/** «اسحب الليد وحوّله» (1.14, M-01 4.1): Operations, the Sales Director and the admin hand a lead to a salesperson. */
/**
 * The list's bulk bar (demo shell.js renderBulk): the picked leads go to one salesperson («حوّل لسيلز…», the same rule
 * as «اسحب الليد وحوّله» 1.14) and / or one stage («غيّر المرحلة…»; Visit / Meeting need a time and units, so not here).
 */
export const LeadBatch = z.object({
  ids: z.array(z.string().min(1).max(40)).min(1, "اختار ليد واحد على الأقل").max(100, "100 ليد بالكتير في المرة"),
  to: z.string().min(1).max(40).optional(),
  stage: z.enum(LEAD_STAGES).refine((s) => s !== "Visit" && s !== "Meeting", "الـ Showing / Meeting محتاجة ميعاد ووحدات · من درج الليد")
    .refine((s) => !needsCancelReason(s), "الـ Cancellation محتاجة سبب لكل ليد · من درج الليد").optional(),
}).refine((b) => b.to || b.stage, { message: "اختار سيلز أو مرحلة" });
export type LeadBatch = z.infer<typeof LeadBatch>;
/** How a bulk action went: the leads it was applied to, and each one it wasn't with why (out of scope, already there…). */
export interface LeadBatchResult { done: number; failed: Array<{ id: string; error: string }> }

// 14.7: «الجديد يشوف الكومنتات القديمة؟» — no by default
/** Nancy 16/12: a comment for the salesperson's Team Leader — the salesperson doesn't see it. */
const TlCommentText = z.string({ invalid_type_error: "اكتب الكومنت" }).trim().max(1000, "الكومنت طويل · 1000 حرف بالكتير");
export const AssignLead = z.object({ to: z.string({ required_error: "اختار السيلز", invalid_type_error: "اختار السيلز" }).min(1, "اختار السيلز").max(40), showOldComments: z.boolean().default(false),
  tlComment: TlCommentText.optional() });
export const TlComment = z.object({ text: TlCommentText.pipe(z.string().min(1, "اكتب الكومنت")) });
export type TlComment = z.infer<typeof TlComment>;
export type AssignLead = z.infer<typeof AssignLead>;

/**
 * The narrowing questions' answers (M-03 3.2, the requirements' proposed examples, as the demo asks them), kept on
 * the lead. An empty answer is «مش مهم».
 */
const blank = (v: unknown) => (v === "" || v === null ? undefined : v);
export const RecommendAnswers = z.object({
  project: z.preprocess(blank, z.string().trim().max(160).optional()),
  floor: z.preprocess(blank, z.literal("ground").optional()),
  parking: z.preprocess(blank, z.coerce.number().int().min(1, "الـ Parking من 1").max(20, "الـ Parking كبير أوي").optional()),
  area: z.preprocess(blank, z.literal("same").optional()),
  split: z.preprocess(blank, z.literal("no").optional()),
  payment: z.preprocess(blank, z.string().trim().max(80).optional()),
  deliveryBy: z.preprocess(blank, CalendarDay.optional()),
}).strict();
export type RecommendAnswers = z.infer<typeof RecommendAnswers>;

/** «اعمل PDF list وابعتها» (2.13, M-01 6.1 · M-03 6.1): the units picked for the client, in the order picked. */
export const UnitListInput = z.object({
  unitIds: z.array(z.string().min(1).max(40), { required_error: "اختار وحدة واحدة على الأقل", invalid_type_error: "اختار وحدة واحدة على الأقل" })
    .min(1, "اختار وحدة واحدة على الأقل").max(30, "30 وحدة بالكتير في اللستة").transform((u) => [...new Set(u)]),
});
export type UnitListInput = z.infer<typeof UnitListInput>;

/** A suggested unit as the lead's «الوحدات» tab shows it (no owner details: those are Manar's). */
export interface RecommendedUnit {
  id: string; code: string; type: string; project: string; area: string; floor: string | null; space: number; condition: string; parking: number;
  minSplit: number | null;
  /** the client's price: a month's rent (Rent) or the total; null when the unit has none for this type */
  price: string | null; monthly: boolean;
  split: boolean; sameArea: boolean; match: number;
  /** 14.11: the client visited it already (shown first, with a mark) */
  visited?: boolean;
}
/** The tab: what the client wants, the ± tolerance (a setting), the answers, the choices for the questions, the units. */
export interface Recommendations {
  tolerancePct: number;
  client: { type: string; space: number | null; condition: string | null; budget: string | null; area: string };
  answers: RecommendAnswers;
  projects: string[]; paymentMethods: string[];
  items: RecommendedUnit[];
}

/**
 * One line of «مهامي النهارده» (1.22, demo home.js) from the leads: a lead whose SLA clock is running out, or a
 * Visit / Meeting due today or late and not marked yet. `tone`: «bad» = late, "" = today.
 */
export interface LeadTodayItem {
  /**
   * 1.34 adds: «newLead» (Operations: a New Lead from Telesales and its clock) · «telesales» (back to her on the 3rd
   * rotation) · «draftAdmin» (the daily Alarm, no single lead) · «postpone» (a postponement waiting for the TL) ·
   * «noAnswer» (the salesperson's «كلّمه» every remindH hours).
   */
  kind: "sla" | "visit" | "tlNote" | "newLead" | "telesales" | "draftAdmin" | "postpone" | "noAnswer"; tone: "bad" | "warn" | "";
  /** 1.33: the Team Leader's note, on the salesperson's board until they open the lead */
  tlNote: string | null;
  lead: { id: string; name: string } | null; salesperson: string | null;
  sla: LeadRow["sla"]; visit: { id: string; kind: "Visit" | "Meeting"; at: string } | null;
  /** newLead: minutes left on Operations' clock (negative = late) */
  minutesLeft?: number;
  /** postpone: the salesperson's reason */
  reason?: string;
  /** draftAdmin: how many wait, how many came today, and the first few («name (stage · from)») */
  drafts?: { waiting: number; today: number; leads: { name: string; stage: string; from: string | null }[] };
  /** noAnswer: the rules' «كل N ساعات» */
  remindH?: number;
}

/**
 * «إدخال جماعي (شيت أرقام)» (1.19, M-01 · answers-leads-telesales): the mobiles as typed or read from a sheet, with
 * the channel and the campaign they came from. The server finds the mobiles in the text (bulkMobiles).
 */
export const BulkRequest = z.object({
  numbers: z.string({ required_error: "اكتب الأرقام" }).trim().min(1, "اكتب الأرقام").max(200_000, "الأرقام كتير · قسّمها"),
  channel: z.string({ required_error: "اختار الـ channel" }).trim().min(1, "اختار الـ channel").max(80),
  campaignId: Id.optional(),
});
export type BulkRequest = z.infer<typeof BulkRequest>;

/** «وافق ووزّع» or «ارفض الطلب» (the reason is required to reject). */
export const BulkDecision = z.object({ approve: z.boolean(), reason: z.string().trim().max(500).optional() })
  .refine((d) => d.approve || !!d.reason, { message: "اكتب سبب الرفض", path: ["reason"] });
export type BulkDecision = z.infer<typeof BulkDecision>;

/** «شيله» / «رجّعه» a salesperson from this request's distribution. */
export const BulkExclude = z.object({ excluded: z.boolean() });
export type BulkExclude = z.infer<typeof BulkExclude>;

export interface BulkSent { id: string; count: number; duplicates: number }
export interface BulkPerson { id: string; name: string; onLeave: boolean; excluded: boolean; count: number }
/** Operations' «مراجعة التوزيع»: how many are new, how many we already have, and each salesperson's share today. */
export interface BulkReview {
  id: string; at: string; by: { id: string; name: string }; channel: string; campaign: { id: string; name: string } | null;
  total: number; duplicates: number; fresh: number; people: BulkPerson[];
}

/** 1.17 · a New Lead from Telesales waiting for Operations (demo «Telesales بعتت … كـ New Lead»), with its clock. */
export interface NewLeadRequestRow {
  id: string; code: string; name: string; area: string; requestedAt: string; by: { id: string; name: string } | null;
  /** minutes left of Operations' time (negative = late), from the server's clock */
  minutesLeft: number;
}

/** Operations' decision: «الروتيشن العادي» or a chosen salesperson (an employee id). */
export const RouteNewLead = z.object({ to: z.string({ required_error: "اختار", invalid_type_error: "اختار" }).min(1, "اختار").max(40) });
export type RouteNewLead = z.infer<typeof RouteNewLead>;
export const ROTATION = "rotation";

/** 1.26 · 1.27 · which Draft tab: «Draft» (idle leads) or «Draft Admin» (Not Interested / Cancellation). */
export const DraftKind = z.enum(["draft", "admin"]);
export type DraftKind = z.infer<typeof DraftKind>;
/** The bulk bar's «أرشفة»: the picked leads go to one Draft tab, like the drawer's (client 2/12). */
export const LeadBatchArchive = z.object({ ids: LeadBatch.innerType().shape.ids, to: DraftKind });
export type LeadBatchArchive = z.infer<typeof LeadBatchArchive>;
/**
 * Client 14/12 «Bulk Edit»: the fields picked in the bulk bar's form go to every lead ticked; a field left out keeps
 * each lead's own value. Each lead goes through the same checks as its own «تعديل البيانات» (scope, M-09, audit).
 */
export const LeadBulkFields = UpdateLead.pick({ kind: true, company: true, area: true, type: true, propertyType: true, space: true, condition: true, budget: true, note: true }).partial()
  // client 14/12: the Channel too (with its type and campaign, which go with it)
  .extend({ channel: z.string().trim().min(1).max(80).optional(), channelType: z.string().trim().max(80).optional(), campaignId: Id.optional() });
export type LeadBulkFields = z.infer<typeof LeadBulkFields>;
export const LeadBatchEdit = z.object({ ids: LeadBatch.innerType().shape.ids, fields: LeadBulkFields })
  .refine((b) => Object.values(b.fields).some((v) => v !== undefined), { path: ["fields"], message: "اختار حاجة تتعدل" })
  .refine((b) => b.fields.channel || (!b.fields.channelType && !b.fields.campaignId), { path: ["fields", "channel"], message: "اختار الـ Channel الأول" });
export type LeadBatchEdit = z.infer<typeof LeadBatchEdit>;
/** Client 14/12: «امسح» sends leads to the Trash; «رجّع» brings them back. */
export const LeadBatchIds = z.object({ ids: LeadBatch.innerType().shape.ids });
export type LeadBatchIds = z.infer<typeof LeadBatchIds>;
/** A lead in the Trash: what it was, and when it was deleted. */
export interface TrashLeadView { id: string; code: string; name: string; stage: string; area: string; type: string; assignedTo: string | null; deletedAt: string }
/** Which archive tab; client 14/12: with the leads list's filters too (LeadFilters, the rest of the query), its own set. */
export const DraftQuery = z.object({ kind: DraftKind.default("draft") });
/** The drawer's «أرشفة» (client 2/12): which tab the lead goes to — there's no default, the person picks. */
export const ArchiveLead = z.object({ to: DraftKind });
export type ArchiveLead = z.infer<typeof ArchiveLead>;
export type DraftQuery = z.infer<typeof DraftQuery>;

/** One lead waiting in a Draft tab (demo: الليد · المرحلة · كان عند · اتسحب · آخر أكشن · وزّعه على). */
export interface DraftRow {
  id: string;
  lead: { id: string; code: string; name: string; company: string | null; stage: string; kind: LeadKind; area: string };
  from: { id: string; name: string } | null;
  at: string; days: number | null; lastAction: string;
  /** «يفضل في الـ Draft» was chosen: it stays, the clock stopped */
  kept: boolean;
  /** minutes left of Operations' time to decide (negative = late) */
  minutesLeft: number;
}

/** Operations' decision: "keep" (stays), "rotation", or a salesperson's employee id (the one it came from = «رجّعه»). */
export const DraftDecision = z.object({ to: z.string({ required_error: "اختار", invalid_type_error: "اختار" }).min(1, "اختار").max(40) });
export type DraftDecision = z.infer<typeof DraftDecision>;
/** «امسح» on the picked rows of one archive tab (client 2/12): the Draft rows' ids, all from `kind`'s tab. */
export const DraftDelete = z.object({ kind: DraftKind, ids: z.array(z.string().min(1).max(40)).min(1, "اختار ليد واحد على الأقل").max(500, "500 ليد بالكتير في المرة") });
export type DraftDelete = z.infer<typeof DraftDelete>;
export const KEEP = "keep";
/** The Draft Admin's «Telesales» choice (1.27): the Telesales «قواعد الليدز» names. */
export const TELESALES = "telesales";

/** M-01 · Telesales' «اللي بعتيها» (client, 11 Nov): today's or all, or only the ones in No Answer now. */
export const SentLeadsQuery = Page.extend({
  range: z.enum(["today", "all"]).default("today"),
  noAnswer: z.preprocess((v) => v === "1" || v === "true" || v === true, z.boolean()).default(false),
});
export type SentLeadsQuery = z.infer<typeof SentLeadsQuery>;
/** A lead she sent: what she entered and to whom it went — none of the salesperson's actions, only «No Answer now». */
export interface SentLead { id: string; code: string; name: string; phones: string[]; area: string; type: string; to: string | null; sentAt: string; noAnswer: boolean }
export interface SentLeads { items: SentLead[]; total: number; page: number; pageSize: number; counts: { today: number; all: number; noAnswer: number } }

/** M-01 · Tags (client, 11 Nov): the salespeople working a lead with its owner, each waiting for the TL's approval. */
export const TagRequest = z.object({ leadId: Id, employeeIds: z.array(Id).min(1, "اختار السيلز اللي شغالين معاك").max(5, "أقصى عدد 5 سيلز") });
export type TagRequest = z.infer<typeof TagRequest>;
export const TagDecision = z.object({ approve: z.boolean({ required_error: "وافق أو ارفض" }) });
export type TagDecision = z.infer<typeof TagDecision>;
export const TagsQuery = z.object({ leadId: Id.optional() });
export type TagsQuery = z.infer<typeof TagsQuery>;
export interface LeadTagRow {
  id: string; lead: { id: string; code: string; name: string }; tagged: string; by: string; approver: string | null;
  status: "PENDING" | "APPROVED" | "REJECTED"; at: string; decidedAt: string | null;
  /** the person reading may approve / reject it */
  canDecide: boolean;
}
export interface LeadTags { items: LeadTagRow[]; toDecide: number; pending: number }

