import { z } from "zod";
import { DOC_FIELD_KINDS, TEMPLATE_MODES, type DocField, type PaperKind, type DocStatus } from "@places/domain";
import { Id } from "./common.ts";
import { ContractRequestData } from "./contracts.ts";

/**
 * «المستندات» (client 25 Nov, then Nancy 2/12: the one place for every document request). A document TYPE is set up by
 * the Office Manager: its boxes, who requests it, who prepares it, «بلّغ بس» or «لازم موافقة», who approves, who is told,
 * an optional Word file (its blanks are boxes too) and the stamp. A request is filled from its type and becomes a task
 * for whoever prepares it; they upload the PDF (or refuse it) and it goes back to the requester.
 */

/**
 * One box as the manager sets it, in the order she wants. No `id` = a box she just added (the server numbers it); a
 * Word blank keeps its id (its place in the file) and may be marked `skip` («مش خانة»).
 */
export const TemplateFieldInput = z.object({
  id: z.number().int().positive().optional(),
  label: z.string().trim().min(1, "اكتب اسم الخانة").max(80, "الاسم طويل"),
  kind: z.enum(DOC_FIELD_KINDS).default("text"),
  required: z.boolean().default(false),
  options: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
  skip: z.boolean().default(false),
}).refine((f) => f.kind !== "choice" || f.options.length > 0, { path: ["options"], message: "اكتب اختيارات القايمة" });
export type TemplateFieldInput = z.infer<typeof TemplateFieldInput>;

const People = z.array(Id).max(200);
const Roles = z.array(z.string().max(40)).max(40);
/** «نوع مستند جديد»: its name, and a Word file if it has one (its blanks become its first boxes). */
export const NewTemplate = z.object({ name: z.string().trim().min(2, "اكتب اسم المستند").max(80, "الاسم طويل"), fileId: Id.optional() });
export type NewTemplate = z.infer<typeof NewTemplate>;
export const TemplateSettings = z.object({
  name: z.string().trim().min(2, "اكتب اسم المستند").max(80, "الاسم طويل"),
  fields: z.array(TemplateFieldInput).max(200),
  seeRoles: Roles, seeUserIds: People,
  /** who it goes to as a task to prepare it (client 2/12): roles and/or people; none = nobody prepares it */
  prepareRoles: Roles.default([]), prepareUserIds: People.default([]),
  mode: z.enum(TEMPLATE_MODES),
  approverIds: People, notifyIds: People,
  stamp: z.boolean(),
  active: z.boolean(),
}).refine((t) => t.mode !== "approve" || t.approverIds.length > 0, { path: ["approverIds"], message: "اختار مين يوافق" });
export type TemplateSettings = z.infer<typeof TemplateSettings>;

export type TemplateField = DocField;
/** What someone requesting sees: the boxes to fill, whether it waits for an approval and whether someone prepares it. */
export interface TemplateCard {
  id: string; name: string; kind: PaperKind; mode: (typeof TEMPLATE_MODES)[number];
  fields: Array<Pick<DocField, "id" | "label" | "kind" | "required" | "options">>;
  prepared: boolean; word: boolean;
}
/** The manager's view of a type: everything it's set to, the marks its Word file has. */
export interface TemplateView extends Omit<TemplateCard, "fields"> {
  fields: TemplateField[];
  file: { id: string; name: string } | null;
  seeRoles: string[]; seeUserIds: string[]; prepareRoles: string[]; prepareUserIds: string[]; approverIds: string[]; notifyIds: string[];
  stamp: boolean; active: boolean;
  marks: { stamp: boolean; signature: boolean };
  issued: number;
  updatedAt: string;
}
/** The setup form's choices: the roles, and the people by name. */
export interface PaperOptions { roles: Array<{ key: string; name: string }>; people: Array<{ id: string; name: string }> }

/**
 * «طلب مستند»: a value per box id (a file box: the uploaded file's id); a contract type sends #640's request data
 * instead. The link is optional: one of the requester's leads or clients, or (a contract) one of his Done Deals.
 */
export const IssueDocument = z.object({
  templateId: Id,
  values: z.record(z.string().regex(/^\d+$/), z.string().trim().max(2000, "النص طويل")).refine((v) => Object.keys(v).length <= 200).default({}),
  contract: ContractRequestData.optional(),
  leadId: Id.optional(), clientId: Id.optional(), dealId: Id.optional(),
}).refine((d) => [d.leadId, d.clientId, d.dealId].filter(Boolean).length <= 1, { path: ["leadId"], message: "اربط المستند بحاجة واحدة بس" });
export type IssueDocument = z.infer<typeof IssueDocument>;
export const DecideDocument = z.object({ approve: z.boolean(), note: z.string().trim().max(500, "الملاحظة طويلة").optional() })
  .refine((d) => d.approve || !!d.note, { path: ["note"], message: "اكتب سبب الرفض" });
export type DecideDocument = z.infer<typeof DecideDocument>;
/** The preparer's file: the finished PDF. */
export const PrepareDocument = z.object({ fileId: Id });
export type PrepareDocument = z.infer<typeof PrepareDocument>;
export const RejectDocument = z.object({ note: z.string().trim().min(2, "اكتب سبب الرفض").max(500, "الملاحظة طويلة") });
export type RejectDocument = z.infer<typeof RejectDocument>;
/** The link picker's search: the requester's own leads and clients (his data scope). */
export const PaperLinkQuery = z.object({ q: z.string().trim().max(80).default("") });
export type PaperLinkQuery = z.infer<typeof PaperLinkQuery>;
export interface PaperLink { kind: "lead" | "client" | "deal"; id: string; label: string; sub: string }

export interface PaperRow {
  id: string; code: string; template: { id: string; name: string; kind: PaperKind };
  by: { id: string; name: string };
  /** by box id («استخدمه تاني» fills the same box again; two boxes may share a label); a file box carries its file */
  values: Array<{ id: number; label: string; value: string; fileId?: string }>;
  /** a contract type's request (#640's data), for whoever prepares it */
  contract: ContractRequestData | null;
  status: DocStatus;
  link: PaperLink | null;
  /** the contract it made (a contract type linked to a Done Deal) */
  contractId: string | null;
  /** the file may be downloaded: the requester once it's ready; the preparers, approvers and managers any time */
  canDownload: boolean;
  /** I prepare it and it's waiting for me */
  canPrepare: boolean;
  decidedBy: string | null; decidedAt: string | null; note: string | null;
  preparedBy: string | null; preparedAt: string | null;
  createdAt: string;
}
