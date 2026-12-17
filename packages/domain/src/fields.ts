import type { ModuleKey } from "./permissions.ts";
import { inventory } from "./fields/inventory.ts";
import { leads } from "./fields/leads.ts";
import { deals } from "./fields/deals.ts";
import { clients } from "./fields/clients.ts";
import { contracts } from "./fields/contracts.ts";
import { notactive } from "./fields/notactive.ts";
import { tasks } from "./fields/tasks.ts";
import { marketing } from "./fields/marketing.ts";
import { hr } from "./fields/hr.ts";
import { tickets } from "./fields/tickets.ts";
import { finance } from "./fields/finance.ts";
import { procurement } from "./fields/procurement.ts";
import { reports } from "./fields/reports.ts";
import { kpis } from "./fields/kpis.ts";
import { access } from "./fields/access.ts";

/**
 * Field permissions (M-09, RECA TECH proposal agreed with the client's admin needs): on top of a role's actions on a
 * module, the admin decides field by field what the role sees — «ظاهر» (show), «قراية بس» (read: shown, not editable)
 * or «مخفي» (hide: gone from the tables, details, forms, filters, exports and documents). The API enforces it; the
 * screens only follow. These rules can only hide more: what the requirements already keep from a role (the owner's
 * number for sales, the commission in a PDF) stays hidden whatever is set here.
 */
export const FIELD_MODES = ["show", "read", "hide"] as const;
export type FieldMode = (typeof FIELD_MODES)[number];

export interface FieldDef {
  key: string;
  /** the column's name as the sheet shows it */
  label: string;
  /** the unit's identity: never hidden or locked (code, type, building name) */
  locked?: boolean;
  /** a create form can't be saved without it: not hideable from a role that creates in the module */
  required?: boolean;
  /** what goes with it: derived values (the total from the price) and the other names screens give it */
  covers?: readonly string[];
  /** entered on a new record even by a role it's hidden from (write, not read: 2.36 the unit's owner and agent) */
  writeOnCreate?: boolean;
}

/** Module by module (one file each, so modules are added side by side); a module with no fields isn't offered. */
export const FIELDS: Partial<Record<ModuleKey, readonly FieldDef[]>> = Object.fromEntries(
  Object.entries({ inventory, leads, deals, clients, contracts, notactive, tasks, marketing, hr, tickets, finance, procurement, reports, kpis, access }).filter(([, f]) => f.length),
);

/**
 * 2.36 · the field rules a role starts with (seed, a new custom role): the unit's owner (Contact / Number, Resale's
 * «اسم الأونر», Income's «الاسم») and its Agent are the Inventory Manager's only — even the Super Admin doesn't see them
 * (Ahmed's request, demo inventory.js `seesUnitPrivate`). The admin can show them to a role later in the matrix.
 */
export const UNIT_PRIVATE_FIELDS = ["ownerName", "ownerPhone", "agent"] as const;
export const UNIT_PRIVATE_ROLE = "inventory";
export function defaultFieldRules(roleKey: string): { module: ModuleKey; field: string; mode: FieldMode }[] {
  return roleKey === UNIT_PRIVATE_ROLE ? [] : UNIT_PRIVATE_FIELDS.map((field) => ({ module: "inventory", field, mode: "hide" }));
}

/**
 * Client 29/11 «منار فقط اللي بتشوف [بيانات الملاك] وهي بتتحكم في البرميشن مين يشوفها تاني»: Manar (the Inventory
 * Manager; the Super Admin too) opens the owners' data to a person, one by one. Who may give it:
 */
export const OWNER_DATA_GRANTORS = [UNIT_PRIVATE_ROLE, "admin"] as const;
export const grantsOwnerData = (roles: readonly string[]): boolean => roles.some((r) => (OWNER_DATA_GRANTORS as readonly string[]).includes(r));

/**
 * client 14/12 «سيب بس نانسي واحمد اسلام ومحمد صفوت»: the only people Manar may open Contact · Number · Agent to are
 * the Office Manager and the Super Admins (by role, so a new one in those roles is offered too).
 */
export const OWNER_DATA_ELIGIBLE = ["officemgr", "admin"] as const;

/** The owner's fields that grant opens: the unit's owner and Agent (2.36), and the Not Active sheets' owner number. */
export const OWNER_DATA_FIELDS: Partial<Record<ModuleKey, readonly string[]>> = { inventory: UNIT_PRIVATE_FIELDS, notactive: ["number"] };

/** A person Manar opened the owners' data to: those fields show for them, whatever their roles' rules say. */
export function withOwnerData(rules: FieldRules): FieldRules {
  const out: Partial<Record<ModuleKey, Record<string, FieldMode>>> = {};
  for (const [m, r] of Object.entries(rules) as [ModuleKey, Readonly<Record<string, FieldMode>>][]) {
    const open = OWNER_DATA_FIELDS[m] ?? [];
    const kept = Object.fromEntries(Object.entries(r).filter(([k]) => !open.includes(k)));
    if (Object.keys(kept).length) out[m] = kept;
  }
  return out;
}

/** The rules that differ from «show», module by module: a role's, or a person's merged from their roles. */
export type FieldRules = Partial<Record<ModuleKey, Readonly<Record<string, FieldMode>>>>;

const RANK: Record<FieldMode, number> = { show: 2, read: 1, hide: 0 };

/**
 * M-09 2.2 · 4.1 «في حدود دوره», for fields: the Operations Head gives a person of his team a field only as open as it
 * is for himself («ظاهر» > «قراية بس» > «مخفي»), as with the buttons (withinOwnPermissions) and the pages' parts.
 */
export const fieldWithinOwn = (mine: FieldMode, next: FieldMode): boolean => RANK[next] <= RANK[mine];

/**
 * Several roles: the most permissive wins, like the actions (a role with no rule for a field shows it). So a field is
 * hidden only when every role of the person hides it.
 */
export function mergeFieldRules(roles: readonly FieldRules[]): FieldRules {
  if (!roles.length) return {};
  const out: Partial<Record<ModuleKey, Record<string, FieldMode>>> = {};
  for (const m of Object.keys(FIELDS) as ModuleKey[]) {
    for (const { key } of FIELDS[m]!) {
      const mode = roles.map((r) => r[m]?.[key] ?? "show").reduce((a, b) => (RANK[b] > RANK[a] ? b : a));
      if (mode !== "show") (out[m] ??= {})[key] = mode;
    }
  }
  return out;
}

/**
 * Client 14/12 · a person's own field exceptions over what their roles give (picked on «الصلاحيات» for one person):
 * each field they name takes that mode — «show» too, opening a field the roles hide — the rest stay the roles'. The
 * unit's identity stays shown whatever is saved.
 */
export function withPersonFields(fromRoles: FieldRules, person: FieldRules): FieldRules {
  const out: Partial<Record<ModuleKey, Record<string, FieldMode>>> = {};
  for (const m of Object.keys(FIELDS) as ModuleKey[]) {
    for (const f of FIELDS[m]!) {
      const mode = f.locked ? "show" : person[m]?.[f.key] ?? fromRoles[m]?.[f.key] ?? "show";
      if (mode !== "show") (out[m] ??= {})[f.key] = mode;
    }
  }
  return out;
}

export interface FieldAccess {
  mode(module: ModuleKey, key: string): FieldMode;
  /** every key hidden in the module, with what each hidden field covers */
  hidden(module: ModuleKey): ReadonlySet<string>;
  /** every key the person may not change (hidden or read only), with what each covers */
  fixed(module: ModuleKey): ReadonlySet<string>;
}

export function fieldAccess(rules: FieldRules): FieldAccess {
  const keys = (m: ModuleKey, test: (mode: FieldMode) => boolean) =>
    new Set((FIELDS[m] ?? []).filter((f) => !f.locked && test(rules[m]?.[f.key] ?? "show")).flatMap((f) => [f.key, ...(f.covers ?? [])]));
  return {
    mode: (m, key) => (FIELDS[m]?.find((f) => f.key === key)?.locked ? "show" : rules[m]?.[key] ?? "show"),
    hidden: (m) => keys(m, (x) => x === "hide"),
    fixed: (m) => keys(m, (x) => x !== "show"),
  };
}

/**
 * Why a role can't get this rule (null = it can): an unknown field, the unit's identity, or a field its create form
 * needs while the role creates in that module.
 */
export function fieldRuleProblem(module: ModuleKey, key: string, mode: FieldMode, roleCreates: boolean): string | null {
  const f = FIELDS[module]?.find((x) => x.key === key);
  if (!f) return "الحقل ده مش موجود";
  if (f.locked && mode !== "show") return `«${f.label}» لازم يفضل ظاهر`;
  if (f.required && mode === "hide" && roleCreates) return `«${f.label}» إجباري في الإضافة: الدور ده بيضيف، فمينفعش يتخفى عنه`;
  return null;
}

/**
 * M-09 field permissions in the Audit Log: a record's before / after carry the entity's fields, so the ones hidden from
 * the reader go, at any depth (the log mustn't show what the module's own screens keep from them).
 */
export function withoutFields(value: unknown, hidden: ReadonlySet<string>): unknown {
  if (!hidden.size || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => withoutFields(v, hidden));
  return Object.fromEntries(Object.entries(value).filter(([k]) => !hidden.has(k)).map(([k, v]) => [k, withoutFields(v, hidden)]));
}
