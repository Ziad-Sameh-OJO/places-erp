/**
 * «المستندات» as the one place for every document request (client, Nancy 2/12): the Office Manager defines the
 * document types herself — the boxes each one asks for, who may request it, who prepares it, who approves — and every
 * request is checked against its type's own boxes. The Word side (blanks, stamp) stays in word-templates.ts.
 */

/** A box's kind: words, a number, money (piasters, typed as pounds), a day, one of a list, an uploaded file. */
export const DOC_FIELD_KINDS = ["text", "number", "money", "date", "choice", "file"] as const;
export type DocFieldKind = (typeof DOC_FIELD_KINDS)[number];

/** «عقد إيجار» / «عقد بيع» are built in: #640's own form and its installment table, not boxes she defines. */
export const PAPER_KINDS = ["custom", "rent", "sale"] as const;
export type PaperKind = (typeof PAPER_KINDS)[number];

/** مستني (an approval) · بيتجهز (with whoever prepares it) · جاهز · مرفوض; «approved» = ready, from before 2/12. */
export const DOC_STATUSES = ["pending", "preparing", "ready", "approved", "rejected"] as const;
export type DocStatus = (typeof DOC_STATUSES)[number];

export interface DocField {
  /** stable within its type: a Word blank keeps its place in the file (1, 2, 3…); a box she adds gets the next number */
  readonly id: number;
  readonly label: string;
  readonly kind: DocFieldKind;
  readonly required: boolean;
  /** the list of a «choice» box */
  readonly options: readonly string[];
  /** a Word blank she marked «مش خانة» (an ellipsis that is only punctuation) */
  readonly skip?: boolean;
  /** a Word blank's words around it (only the file's fields have it) */
  readonly context?: string;
  readonly named?: boolean;
}

/** A box as stored: the Word blanks of 25 Nov had no kind yet — optional text. */
export const docField = (f: Partial<DocField> & { id: number; label: string }): DocField => ({ ...f, kind: f.kind ?? "text", required: f.required ?? false, options: f.options ?? [] });

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (v: string) => DAY.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/** What's wrong with one filled box, or null. Money may be typed with thousands commas (50,000). */
function valueProblem(f: DocField, v: string): string | null {
  switch (f.kind) {
    case "number": return /^-?\d{1,15}(\.\d{1,6})?$/.test(v) ? null : `«${f.label}» لازم يبقى رقم`;
    case "money": return /^\d{1,12}(\.\d{1,2})?$/.test(v.replace(/,/g, "")) ? null : `«${f.label}» لازم يبقى مبلغ بالأرقام`;
    case "date": return isDay(v) ? null : `«${f.label}» لازم يبقى تاريخ`;
    case "choice": return f.options.includes(v) ? null : `اختار «${f.label}» من القايمة`;
    case "file": return v.length <= 40 ? null : `«${f.label}» ملف مش موجود`;
    default: return v.length <= 2000 ? null : `«${f.label}» طويلة`;
  }
}

/**
 * A request's values checked against its type's boxes (server side, built from the type's definition): the required
 * ones filled, each by its kind; boxes the type doesn't have are dropped. A type with boxes needs one at least.
 */
export function checkDocValues(fields: readonly DocField[], input: Readonly<Record<string, string | undefined>>): { values: Record<string, string> } | { problem: string } {
  const values: Record<string, string> = {};
  const asked = fields.filter((f) => !f.skip);
  for (const f of asked) {
    const v = (input[String(f.id)] ?? "").trim();
    if (!v) {
      if (f.required) return { problem: `اكتب «${f.label}»` };
      continue;
    }
    const problem = valueProblem(f, v);
    if (problem) return { problem };
    values[String(f.id)] = f.kind === "money" ? v.replace(/,/g, "") : v;
  }
  if (asked.length && !Object.keys(values).length) return { problem: "املا خانة واحدة على الأقل" };
  return { values };
}

/** Who a type goes to as a task to prepare it: these roles or these people; nobody listed = no preparing step. */
export interface Preparers { readonly prepareRoles: readonly string[]; readonly prepareUserIds: readonly string[] }
export const hasPreparers = (t: Preparers): boolean => t.prepareRoles.length > 0 || t.prepareUserIds.length > 0;
export const preparesDoc = (t: Preparers, me: { id: string; roles: readonly string[] }): boolean =>
  t.prepareUserIds.includes(me.id) || me.roles.some((r) => t.prepareRoles.includes(r));

/**
 * Where a new request starts: «لازم موافقة» waits for an approver first; then it goes to whoever prepares it; a type
 * nobody prepares is ready at once (its filled Word file, as on 25 Nov).
 */
export const requestStatus = (mode: "notify" | "approve", prepared: boolean): DocStatus => (mode === "approve" ? "pending" : prepared ? "preparing" : "ready");
/** After the approval: to whoever prepares it, or ready («approved», the filled Word file). */
export const approvedStatus = (prepared: boolean): DocStatus => (prepared ? "preparing" : "approved");
/** The requester may download once it's ready (or approved). */
export const docIsReady = (s: string): boolean => s === "ready" || s === "approved";
