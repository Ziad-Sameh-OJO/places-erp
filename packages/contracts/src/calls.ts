import { z } from "zod";
import { CALL_OUTCOMES, type CallOutcome, type CallSheetStatus } from "@places/domain";
import { Id, Page, type Paged } from "./common.ts";

/**
 * Client 2/12 «الكولز»: a salesperson's Calls page. Tabs: «من الانفنتوري» (sheets the inventory team sent for his List
 * request), «زوّدتها بنفسي» (sheets he added, approved by Operations), «Draft leads» (leads sent to him from the Taken
 * back), and Operations' «طلبات موافقة».
 */
export const CALLS_TABS = ["inventory", "own", "drafts", "approvals"] as const;
export type CallsTab = (typeof CALLS_TABS)[number];

export const CallsQuery = Page.extend({
  tab: z.enum(CALLS_TABS).default("inventory"),
  sheetId: Id.optional(),
  status: z.enum(["todo", "done"]).optional(), // «لسه» · «اتعمل»
  ownerId: Id.optional(), // a TL / Operations looking at one person's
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
}

/** «Draft leads»: a lead sent to him from the Taken back; done once he called / commented on it since. */
export interface CallDraftView {
  leadId: string; code: string; name: string; stage: string; sentAt: string; owner: CallPerson; done: boolean;
}

export interface CallsPage {
  /** his calls today (Cairo day): what the KPI and the Teams table count */
  today: number;
  canApprove: boolean;
  /** own sheets waiting for Operations (the «طلبات موافقة» badge) */
  pending: number;
  sheets: CallSheetView[];
  rows: Paged<CallRowView> | null;
  drafts: CallDraftView[] | null;
  people: CallPerson[];
}
