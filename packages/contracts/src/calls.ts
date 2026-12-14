import { z } from "zod";
import { CALL_OUTCOMES, NOT_ACTIVE_STATUSES, type CallOutcome, type CallSheetStatus, classifyProblem, quickLineProblem } from "@places/domain";
import { Id, Page, type Paged } from "./common.ts";

/**
 * Client 2/12 «الكولز»: a salesperson's Calls page. Tabs: «من الانفنتوري» (sheets the inventory team sent for his List
 * request), «زوّدتها بنفسي» (sheets he added, approved by Operations), «Draft leads» (leads sent to him from the Taken
 * back), and Operations' «طلبات موافقة».
 */
export const CALLS_TABS = ["inventory", "own", "drafts", "approvals", "reviews"] as const; // «reviews» (client 14/12): Manar's review of the inventory numbers' results
export type CallsTab = (typeof CALLS_TABS)[number];

export const CallsQuery = Page.extend({
  tab: z.enum(CALLS_TABS).default("inventory"),
  sheetId: Id.optional(),
  status: z.enum(["todo", "done", "history"]).optional(), // «لسه» · «اتعمل» · Draft leads he moved to his leads (client 14/12)
  ownerId: Id.optional(), // a TL / Operations looking at one person's
  // client 14/12: «من … لـ …», by the day he called or the day the number reached him
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dateBy: z.enum(["acted", "sent"]).default("acted"),
});
export type CallsQuery = z.infer<typeof CallsQuery>;

const Phone = z.string().trim().regex(/^\d{7,15}$/, "الرقم مش صح");
export const CallLineInput = z.object({
  phone: Phone,
  name: z.string().trim().max(120, "الاسم طويل").nullish(),
  company: z.string().trim().max(160, "اسم الشركة طويل").nullish(),
});

/** A sheet of numbers: the salesperson's own («زوّد بنفسك»), or the inventory team's answer to a List request. */
export const CallSheetInput = z.object({
  title: z.string().trim().min(2, "اكتب اسم الشيت").max(120, "اسم الشيت طويل"),
  channel: z.string().trim().max(80).optional(),
  rows: z.array(CallLineInput).min(1, "مفيش أرقام").max(5_000, "5000 رقم بالكتير · قسّم الشيت"),
});
export type CallSheetInput = z.infer<typeof CallSheetInput>;

/** The action on a row: the call's outcome and / or a comment. */
export const CallActionInput = z.object({
  outcome: z.enum(CALL_OUTCOMES).optional(),
  comment: z.string().trim().max(1000, "الكومنت طويل").optional(),
}).refine((a) => !!a.outcome || !!a.comment, { message: "اختار نتيجة المكالمة أو اكتب كومنت", path: ["outcome"] });
export type CallActionInput = z.infer<typeof CallActionInput>;

/** Client 14/12 «Added by me» › «+ رقم»: whatever he has — a number, a name, a company — at least one. */
export const QuickCallInput = z.object({
  phone: z.string().trim().max(20).optional(),
  name: z.string().trim().max(120, "الاسم طويل").optional(),
  company: z.string().trim().max(160, "اسم الشركة طويل").optional(),
}).superRefine((l, ctx) => { const p = quickLineProblem(l); if (p) ctx.addIssue({ code: "custom", message: p, path: ["phone"] }); });
export type QuickCallInput = z.infer<typeof QuickCallInput>;

/** Client 14/12 «From inventory»: Manar sends units (their owner's number) or Not Active rows to one salesperson. */
export const CallSendInput = z.object({
  to: Id,
  title: z.string().trim().min(2, "اكتب اسم للشيت").max(120, "اسم الشيت طويل"),
  ids: z.array(Id).min(1, "اختار أرقام").max(2_000, "2000 بالكتير مرة واحدة"),
});
export type CallSendInput = z.infer<typeof CallSendInput>;

/** His answer on a number from the inventory, like Marwa's: No Answer · Not True (with its feedback) · Done. */
export const CallResultInput = z.object({
  result: z.enum(NOT_ACTIVE_STATUSES),
  feedback: z.string().trim().max(1000, "الفيدباك طويل").optional(),
}).superRefine((r, ctx) => { const p = classifyProblem(r.result, r.feedback); if (p) ctx.addIssue({ code: "custom", message: p, path: ["feedback"] }); });
export type CallResultInput = z.infer<typeof CallResultInput>;

/** Manar's review of that answer: approved, it lands in the Not Active; refused, with why. */
export const CallReviewInput = z.object({ approve: z.boolean(), reason: z.string().trim().max(500).optional() })
  .refine((d) => d.approve || !!d.reason, { message: "اكتب سبب الرفض", path: ["reason"] });
export type CallReviewInput = z.infer<typeof CallReviewInput>;

/** An action on a Draft lead from the Calls page: how the call went and / or his feedback. */
export const DraftCallInput = z.object({
  outcome: z.enum(CALL_OUTCOMES).optional(),
  feedback: z.string().trim().max(1000, "الفيدباك طويل").optional(),
}).refine((a) => !!a.outcome || !!a.feedback, { message: "اختار نتيجة المكالمة أو اكتب فيدباك", path: ["outcome"] });
export type DraftCallInput = z.infer<typeof DraftCallInput>;

/** Operations' decision on a salesperson's own sheet; a refusal says why. */
export const CallSheetDecision = z.object({
  approve: z.boolean(),
  reason: z.string().trim().max(500).optional(),
}).refine((d) => d.approve || !!d.reason, { message: "اكتب سبب الرفض", path: ["reason"] });
export type CallSheetDecision = z.infer<typeof CallSheetDecision>;

export interface CallPerson { id: string; name: string }
export interface CallLinesView { rows: Array<{ phone: string; name: string | null; company: string | null }>; bad: number[] }

export interface CallSheetView {
  id: string; title: string; channel: string | null; source: "inventory" | "own"; status: CallSheetStatus; reason: string | null;
  owner: CallPerson; createdAt: string; done: number; total: number;
}

export interface CallRowView {
  id: string; sheetId: string; sheetTitle: string; phone: string; name: string | null; company: string | null;
  outcome: CallOutcome | null; comment: string | null; actedAt: string | null; leadId: string | null; sentAt: string;
  /** an action today would count a call (none yet today on this row) */
  countsToday: boolean;
  mine: boolean;
  /** client 14/12: a number from the inventory — answered like Marwa, reviewed by Manar */
  fromInventory: boolean;
  result: string | null;
  review: "pending" | "approved" | "rejected" | null;
  reviewReason: string | null;
  owner: CallPerson;
}

/** «Draft leads»: a lead sent to him from the Taken back; done once he called / commented on it since. */
export interface CallDraftView {
  leadId: string; code: string; name: string; stage: string; sentAt: string; owner: CallPerson; done: boolean;
  /** client 14/12: he moved it to his own leads (kept here as history) */
  movedAt: string | null;
}

export interface CallsPage {
  /** his calls today (Cairo day): what the KPI and the Teams table count */
  today: number;
  canApprove: boolean;
  /** own sheets waiting for whoever holds «الكولز: يوافق» (the «طلبات موافقة» badge) */
  pending: number;
  /** client 14/12: Manar (Not Active: approve) reviews the results on the inventory's numbers */
  canReview: boolean;
  reviews: number;
  /** client 14/12: the calls in the date range picked (the person picked, or everyone in his scope); null without a range */
  periodCalls: number | null;
  /** Manar: may send the inventory's numbers to a salesperson */
  canSend: boolean;
  sheets: CallSheetView[];
  rows: Paged<CallRowView> | null;
  drafts: CallDraftView[] | null;
  people: CallPerson[];
}
