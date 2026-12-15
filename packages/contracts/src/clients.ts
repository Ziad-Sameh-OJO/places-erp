import { z } from "zod";
import type { ClientKind } from "@places/domain";
import { Page } from "./common.ts";

/** M-10 · clients and owners: the list's filters, one file, the contact log. */

/** The list's tabs (demo: الكل · عملاء · ملاك): «عملاء» = everyone who made a deal, «ملاك» = everyone with units. */
export const ClientFilters = Page.extend({
  q: z.string().trim().max(80).optional(),
  kind: z.enum(["client", "owner"]).optional(),
  /** M-10 6.1 «الملاك اللي محتاجين ابديت»: owners with a unit whose last update is over a month old */
  stale: z.enum(["true"]).optional(),
  status: z.enum(["active", "inactive"]).optional(),
});
export type ClientFilters = z.infer<typeof ClientFilters>;

/** M-10 3.1 «موافقة على التواصل التسويقي»: اه / لا. */
export const SetConsent = z.object({ consent: z.boolean({ required_error: "اختار اه أو لا", invalid_type_error: "اختار اه أو لا" }) });
export type SetConsent = z.infer<typeof SetConsent>;
/** M-10 2.3: the client asks to erase their data → management. */
export const AskDeletion = z.object({ reason: z.string({ required_error: "اكتب السبب" }).trim().min(3, "اكتب السبب").max(500, "السبب طويل") });
export type AskDeletion = z.infer<typeof AskDeletion>;

/** M-10 2.1 step 5: one contact (the kind from «أنواع التواصل مع العميل»). */
export const LogInteraction = z.object({
  kind: z.string({ required_error: "اختار نوع التواصل" }).trim().min(1, "اختار نوع التواصل").max(60),
  text: z.string({ required_error: "اكتب التفاصيل" }).trim().min(1, "اكتب التفاصيل").max(1000, "التفاصيل طويلة"),
});
export type LogInteraction = z.infer<typeof LogInteraction>;

export interface ClientRow {
  id: string; name: string; company: string | null; kind: ClientKind; status: "active" | "inactive";
  /** null when the reader may not see this file's numbers (M-10 4.1: owners' numbers are hidden from sales) */
  phones: string[] | null;
  units: number; deals: number; lastContactAt: string;
}

export interface ClientSummary { clients: number; owners: number; ownersStale: number; both: number }

export interface ClientUnit { id: string; code: string; project: string; type: string; space: number; status: string; lastOwnerUpdateAt: string; stale: boolean }
export interface ClientDeal {
  id: string; code: string; unit: string; type: string; status: string; closedAt: string;
  /** which side of the deal this person is: they bought / rented (client) or it's their unit (owner) */
  side: "client" | "owner";
  due: string; paid: string;
}
export interface ClientContract { id: string; code: string; deal: string; startsOn: string; endsOn: string; status: string }
export interface ClientLead { id: string; code: string; stage: string; createdAt: string }
export interface TimelineItem { at: string; text: string; by: string | null }

export interface ClientFile extends Omit<ClientRow, "units" | "deals"> {
  preferredContact: string | null;
  marketingConsent: boolean | null;
  /** M-10 2.3: a request to erase their data is with management */
  deletionAsked: { at: string; by: string | null; reason: string } | null;
  units: ClientUnit[]; deals: ClientDeal[]; contracts: ClientContract[]; leads: ClientLead[];
  /** M-10 3.2: what they paid Places and what's left, as decimal strings */
  balance: { paid: string; remaining: string };
  timeline: TimelineItem[];
  interactionKinds: string[];
}

/** M-10 2.2 «ادمج بالموبايل»: the other file is found by one of its numbers, written any way. */
export const SuggestMerge = z.object({
  phone: z.string({ required_error: "اكتب رقم الملف التاني" }).trim().min(7, "الرقم غلط").max(20, "الرقم غلط"),
});
export type SuggestMerge = z.infer<typeof SuggestMerge>;
export const DecideMerge = z.object({ decision: z.enum(["approve", "reject"]) });
export type DecideMerge = z.infer<typeof DecideMerge>;

export interface MergeSideView { id: string; name: string; kind: ClientKind; phones: string[] }
/** One merge waiting for Operations: the file kept, the file that moves into it, why, and who asked (null = the system). */
export interface ClientMergeRow { id: string; keep: MergeSideView; drop: MergeSideView; reason: string; by: string | null; at: string }

/** The list, and (client 14/12) a searched number that is in a file of a kind the reader may not open: only that it's there. */
export interface ClientList { items: ClientRow[]; total: number; page: number; pageSize: number; elsewhere: "client" | "owner" | null }
