import type { Action, Grants, ModuleKey, RolePolicy } from "./permissions.ts";
import { MODULES } from "./permissions.ts";
import { MODULE_PARTS } from "./parts/index.ts";

/**
 * Client 16/12 (Nancy) «البريمشن… يا الحاجة كلها تتفتح للشخص يا لا، مفروض تكون كل حاجة متفصلة»: under a page's actions,
 * every tab, section and button of the page is a permission of its own («part»). A part rides on one action (its tab
 * on «view», its button on «create», «edit»…): it's open only while that action is, and the admin can close it for a
 * role or open / close it for one person. The API checks the part on its endpoints (`@Part`) and in the services; the
 * screens only follow.
 *
 * Storage keeps today's access as it is: a role has a part unless a rule closes it (no rule = open with its action).
 * The screen «الصلاحيات» opens a part by name: switching on one part of a closed action opens that part alone.
 */
export type PartKind = "tab" | "section" | "button";

export interface PartDef {
  /** unique in its module; camelCase (no dots: it's also a message key) */
  readonly key: string;
  readonly kind: PartKind;
  /** the action it rides on; default «view» */
  readonly needs?: Action;
  /** …of another module (a Dashboard card rides on its data's module, «Done Deal» on «الصفقات: يضيف») */
  readonly of?: ModuleKey;
  /** the tab, drawer or page part it sits in, for the tree on «الصلاحيات» (another part's key, or a group name) */
  readonly in?: string;
  /** its name on «الصلاحيات», in both languages (the screens pick one) */
  readonly ar: string;
  readonly en: string;
}

/** Every module's parts (an empty list = the module is its actions only). */
export const PARTS: Readonly<Record<ModuleKey, readonly PartDef[]>> = Object.fromEntries(MODULES.map((m) => [m, MODULE_PARTS[m]?.parts ?? []])) as Record<ModuleKey, readonly PartDef[]>;
/** The names of the groups a module's parts sit in (the list, the drawer…). */
export const PART_GROUPS: Readonly<Record<ModuleKey, Readonly<Record<string, { readonly ar: string; readonly en: string }>>>> = Object.fromEntries(MODULES.map((m) => [m, MODULE_PARTS[m]?.groups ?? {}])) as Record<ModuleKey, Record<string, { ar: string; en: string }>>;

/** One part's definition, or undefined for a key the catalog doesn't have. */
export const partDef = (m: ModuleKey, key: string): PartDef | undefined => PARTS[m].find((p) => p.key === key);

/** The module action a part rides on. */
export const partNeeds = (m: ModuleKey, p: PartDef): { module: ModuleKey; action: Action } => ({ module: p.of ?? m, action: p.needs ?? "view" });

/** A role as the parts see it: its actions and the parts it closes («module.key»). */
export interface RoleParts extends RolePolicy {
  readonly closed: ReadonlySet<string>;
}

export interface PartAccess {
  /** may the person use this part of the page (its action open, the part not closed)? An unknown key is closed. */
  open(m: ModuleKey, key: string): boolean;
  /** the module's open parts (what the screens get) */
  openIn(m: ModuleKey): string[];
  /**
   * closed by a rule (the roles' or the person's own), whatever the action: for what some people see without the action
   * a part rides on — the Team Leader's Dashboard cards of his team, a KPI follower's or watcher's buttons. There a part
   * still closes by name, and without a rule nothing changes.
   */
  shut(m: ModuleKey, key: string): boolean;
  shutIn(m: ModuleKey): string[];
}

export const partId = (m: ModuleKey, key: string): string => `${m}.${key}`;

/**
 * Whether the roles close a part. Only the roles that give its action count (a role without the page has nothing to
 * close); when none gives it (the person's own exception opened the action), any role closing it closes it. Q48 (the
 * union of roles) holds: one role that gives the part is enough.
 */
export function closedByRoles(m: ModuleKey, p: PartDef, roles: readonly RoleParts[]): boolean {
  const need = partNeeds(m, p);
  const giving = roles.filter((r) => (r.modules[need.module] ?? []).includes(need.action) || (need.action === "view" && (r.modules[need.module]?.length ?? 0) > 0));
  const pool = giving.length ? giving : roles;
  const id = partId(m, p.key);
  return pool.length > 0 && (giving.length ? pool.every((r) => r.closed.has(id)) : pool.some((r) => r.closed.has(id)));
}

/**
 * The person's parts: open when the action it rides on is open in the final grants and the part isn't closed — by
 * the person's own exception (`own`: «module.key» → open or closed) or, without one, by their roles.
 */
export function partAccess(g: Grants, roles: readonly RoleParts[], own: ReadonlyMap<string, boolean> = new Map()): PartAccess {
  const open = (m: ModuleKey, key: string): boolean => {
    const p = partDef(m, key);
    if (!p) return false;
    const need = partNeeds(m, p);
    if (!g.can(need.module, need.action)) return false;
    const mine = own.get(partId(m, key));
    return mine ?? !closedByRoles(m, p, roles);
  };
  const shut = (m: ModuleKey, key: string): boolean => {
    const p = partDef(m, key);
    if (!p) return true;
    const mine = own.get(partId(m, key));
    return mine === undefined ? closedByRoles(m, p, roles) : !mine;
  };
  return { open, openIn: (m) => PARTS[m].filter((p) => open(m, p.key)).map((p) => p.key), shut, shutIn: (m) => PARTS[m].filter((p) => shut(m, p.key)).map((p) => p.key) };
}

/** Everything open: for code paths that run as the system, not as a person (jobs, seeds, tests). */
export const allPartsOpen = (g: Grants): PartAccess => partAccess(g, []);

/**
 * What «الصلاحيات» writes when one part is switched on for a role whose action is closed: the action opens, and every
 * other part riding on it starts closed, so the role gets that part by name and nothing else (client 16/12).
 */
export function siblingsOf(m: ModuleKey, key: string): string[] {
  const p = partDef(m, key);
  if (!p) return [];
  const need = partNeeds(m, p);
  return PARTS[m].filter((x) => x.key !== key && partNeeds(m, x).module === need.module && partNeeds(m, x).action === need.action).map((x) => x.key);
}

/** The keys a role's rule list may hold for a module: only the catalog's. */
export const unknownParts = (m: ModuleKey, keys: readonly string[]): string[] => keys.filter((k) => !partDef(m, k));

/**
 * Every part (of any page) riding on one action: when the action leaves a role or a person, the rules and exceptions
 * on those parts go with it, so opening and closing again leaves nothing behind (client 16/12).
 */
export function partsRidingOn(module: ModuleKey, action: Action): { module: ModuleKey; part: string }[] {
  const out: { module: ModuleKey; part: string }[] = [];
  for (const m of MODULES) for (const p of PARTS[m]) {
    const need = partNeeds(m, p);
    if (need.module === module && need.action === action) out.push({ module: m, part: p.key });
  }
  return out;
}
