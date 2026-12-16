import { dayStart } from "./business-time.ts";

/**
 * M-09 · permissions. Every role has, per module, a set of actions; a person can hold several roles (Q48: the union
 * applies) and can have per-person overrides that replace their roles' set for one module. Plus a data scope.
 * This is the pure rule; the API turns it into CASL abilities and checks it on every endpoint.
 */
export const ACTIONS = ["view", "create", "edit", "approve", "delete", "import", "export"] as const;
export type Action = (typeof ACTIONS)[number];

export const MODULES = [
  "home", "leads", "deals", "settings", "clients", "contracts", "inventory", "notactive", "tasks", "marketing",
  "hr", "tickets", "finance", "procurement", "reports", "kpis", "access", "master", "integrations",
  // «Seats» (client 29/11): three parts, each opened on its own from the matrix
  "sheets_accounts", "sheets_folders", "sheets_profile",
  // «المستندات» (client 2/12): view = «مستنداتي», create = request, edit = prepare what's assigned, approve, import = the types
  "papers",
  "calls", // «الكولز» (client 2/12): the salespeople's Calls page
  // client 14/12 (Nancy): «الملاك» apart from «العملاء» — who sees the clients, the owners, both or one of them
  "owners",
] as const;
export type ModuleKey = (typeof MODULES)[number];

export type DataScope = "own" | "team" | "dept" | "all";
const SCOPE_RANK: Record<DataScope, number> = { own: 0, team: 1, dept: 2, all: 3 };

export interface RolePolicy {
  readonly scope: DataScope;
  readonly modules: Partial<Record<ModuleKey, readonly Action[]>>;
}

export interface Grants {
  readonly scope: DataScope;
  can(module: ModuleKey, action: Action): boolean;
  actions(module: ModuleKey): ReadonlySet<Action>;
}

/** Any action implies view (you can't edit what you can't see). */
const withView = (set: Set<Action>): Set<Action> => (set.size ? set.add("view") : set);

/** The canonical form of one module's actions: no duplicates, view added when anything is granted, fixed order. */
export const normalizeActions = (actions: readonly Action[]): Action[] => {
  const set = withView(new Set(actions));
  return ACTIONS.filter((a) => set.has(a));
};

export function effectiveGrants(
  roles: readonly RolePolicy[],
  overrides: Partial<Record<ModuleKey, readonly Action[]>> = {},
): Grants {
  const per = new Map<ModuleKey, Set<Action>>();
  for (const m of MODULES) {
    const o = overrides[m];
    per.set(m, withView(new Set(o ?? roles.flatMap((r) => r.modules[m] ?? []))));
  }
  const scope = roles.reduce<DataScope>((best, r) => (SCOPE_RANK[r.scope] > SCOPE_RANK[best] ? r.scope : best), "own");
  return {
    scope,
    can: (m, a) => per.get(m)?.has(a) ?? false,
    actions: (m) => per.get(m) ?? new Set(),
  };
}

/** 11.20 · «التقارير والتارجت» belong to the heads (Super Admin, Office Manager: demo app.js REPORT_HEADS). */
export const REPORTS_HEADS = ["admin", "officemgr"] as const;
export const isReportsHead = (roles: readonly string[]): boolean => roles.some((r) => (REPORTS_HEADS as readonly string[]).includes(r));

/**
 * 11.20 (9 Nov): «reports» is the heads' whatever the roles say; anyone else only if a head listed them — then with
 * their role's actions, or at least «view» (demo app.js permStr). Everything else is untouched.
 */
export function gateReports(g: Grants, roles: readonly string[], listed: boolean): Grants {
  if (isReportsHead(roles)) return g;
  const own = g.actions("reports");
  const reports: ReadonlySet<Action> = listed ? (own.size ? own : new Set<Action>(["view"])) : new Set<Action>();
  return {
    scope: g.scope,
    can: (m, a) => (m === "reports" ? reports.has(a) : g.can(m, a)),
    actions: (m) => (m === "reports" ? reports : g.actions(m)),
  };
}

/**
 * Client 10/12: deleting (archiving) a unit is the Inventory Manager's (Manar's role) only, whatever the other roles'
 * matrix says — Super Admin and Office Manager included. Her other inventory actions and everyone else's stay as they are.
 */
export const UNIT_DELETER_ROLE = "inventory";
export function gateUnitDelete(g: Grants, roles: readonly string[]): Grants {
  if (roles.includes(UNIT_DELETER_ROLE)) return g;
  const strip = (m: ModuleKey): ReadonlySet<Action> => (m === "inventory" ? new Set([...g.actions(m)].filter((a) => a !== "delete")) : g.actions(m));
  return { scope: g.scope, can: (m, a) => (m === "inventory" && a === "delete" ? false : g.can(m, a)), actions: strip };
}

/**
 * Client 10/12: Manar sends Not Active rows to anyone, as a task. Whoever has rows sent to them may open «Not Active»
 * and work them (view + edit) whatever the roles say; the rows they see stay theirs only (the service's scope).
 */
export function withSentRows(g: Grants, sent: boolean): Grants {
  if (!sent) return g;
  const notactive: ReadonlySet<Action> = new Set<Action>([...g.actions("notactive"), "view", "edit"]);
  return {
    scope: g.scope,
    can: (m, a) => (m === "notactive" ? notactive.has(a) : g.can(m, a)),
    actions: (m) => (m === "notactive" ? notactive : g.actions(m)),
  };
}

/**
 * M-09 2.4 «الحساب يتوقف في نفس يوم آخر يوم شغل»: the account works through its last working day (a Cairo calendar day,
 * stored as that date's UTC midnight) and stops when the next Cairo day starts — not at UTC midnight, 2–3 hours late.
 */
export function accountEnded(endDate: Date | null, now: Date): boolean {
  if (!endDate) return false;
  const next = new Date(endDate.getTime() + 864e5).toISOString().slice(0, 10);
  return now.getTime() >= dayStart(next).getTime();
}

/**
 * Whoever manages permissions can't take that right away from themselves (would lock everyone out).
 * Returns true when the proposed change is allowed.
 */
export const keepsAccessAdmin = (after: Grants): boolean => after.can("access", "edit");

/**
 * 12.13 · a reset link goes to an account that has a password: an active one, or one in its 15-minute lock (the new
 * password opens it again — demo admin.js «باسورد» for active or locked). An invited one gets its invite again instead.
 */
export const canSendReset = (status: string): boolean => status === "ACTIVE" || status === "LOCKED";

/**
 * Client 29/11 «كله»: the Super Admin and the Office Manager read the whole Audit Log, every module and every field.
 * Everyone else sees only the modules they may open, without the fields hidden from them (M-09 4.1).
 */
export const readsWholeAuditLog = (roles: readonly string[]): boolean => roles.includes("admin") || roles.includes("officemgr");

/** M-09 2.4: 5 wrong tries (password, sign-in code, or current password) in a row lock the account. */
export const MAX_FAILED_SIGN_INS = 5;
/** Client 29/11 «يقفل ربع ساعه و بعدين يتفتح»: the lock opens by itself after 15 minutes. */
export const LOCK_MINUTES = 15;
/** When a lock that starts at `now` opens again. */
export const lockedUntil = (now: Date): Date => new Date(now.getTime() + LOCK_MINUTES * 60_000);
/** Locked while the lock's end is still ahead. */
export const isLocked = (until: Date | null | undefined, now: Date): boolean => !!until && until.getTime() > now.getTime();

/** M-09 2.4: a new sign-in code can be asked for one minute after the last one was sent. */
export const OTP_RESEND_SECONDS = 60;
/** Seconds left before another code may be sent (0 = now). */
export const otpResendWait = (sentAt: Date, now: Date): number =>
  Math.max(0, Math.ceil(OTP_RESEND_SECONDS - (now.getTime() - sentAt.getTime()) / 1000));

/** The screen names of the modules and actions (the demo's wording), shared by the web app and the Excel reports. */
export const MODULE_LABEL: Record<ModuleKey, string> = {
  home: "الرئيسية", leads: "العملاء المحتملين", deals: "الصفقات", settings: "إعدادات التوزيع", clients: "العملاء", owners: "الملاك",
  contracts: "العقود والتحصيل", inventory: "مخزون الوحدات", notactive: "Not Active", tasks: "المهام", marketing: "التسويق",
  hr: "الموارد البشرية", tickets: "التذاكر", finance: "المالية", procurement: "المشتريات", reports: "التقارير والتارجت",
  kpis: "مؤشرات الأداء", access: "الأدوار والصلاحيات", master: "الإعدادات", integrations: "الإشعارات والإيميل",
  sheets_accounts: "Seats · الحسابات", sheets_folders: "Seats · الفولدرز", sheets_profile: "Seats · الكومباني بروفايل",
  papers: "المستندات",
  calls: "الكولز",
};
export const ACTION_LABEL: Record<Action, string> = { view: "يشوف", create: "يضيف", edit: "يعدّل", approve: "يوافق", delete: "يأرشف / يمسح", import: "يستورد", export: "يصدّر" };

/** The Audit Log's actions in words (screen and Excel). */
export const AUDIT_ACTION_LABEL: Record<string, string> = {
  create: "إضافة", update: "تعديل", delete: "مسح", login: "دخول", locked: "اتقفل (5 محاولات غلط)", unlock: "فتح الحساب", disable: "إيقاف",
  enable: "تفعيل", activated: "فعّل حسابه", "password-reset": "غيّر الباسورد (لينك)", "password-changed": "غيّر الباسورد", permissions: "تعديل المصفوفة", parts: "تعديل أجزاء الصفحات",
  "invite-resent": "إعادة إيميل التفعيل", "reset-sent": "إرسال لينك تغيير الباسورد", export: "تصدير", import: "استيراد",
  "handover-asked": "طلب نقل شغل", "handover-approved": "موافقة على نقل شغل", "handover-rejected": "رفض نقل شغل", reassign: "نقل",
};

/** M-09 1.2 · 4.1: the role whose permission edits stop at his own team. */
export const OPS_HEAD = "opshead";

/**
 * Everyone under a manager in the org structure (M-09 7.2 · `managerId`), at any depth: his reports, their
 * reports… Never the manager himself, and a loop in the data can't hang it.
 */
export function teamUnder(managerId: string, people: readonly { id: string; managerId: string | null }[]): Set<string> {
  const team = new Set<string>();
  let frontier = [managerId];
  while (frontier.length) {
    const next = people.filter((p) => p.managerId !== null && frontier.includes(p.managerId) && p.id !== managerId && !team.has(p.id)).map((p) => p.id);
    for (const id of next) team.add(id);
    frontier = next;
  }
  return team;
}

/**
 * M-09 2.2 · 4.1: the Operations Head changes his team's permissions «في حدود دوره»: a module he touches must hold
 * only actions he has himself, before and after the change. So he can't hand out, or take away, what he doesn't
 * have (management and finance stay out of his reach).
 */
export const withinOwnPermissions = (mine: Grants, module: ModuleKey, before: readonly Action[], after: readonly Action[]): boolean =>
  [...before, ...after].every((a) => mine.can(module, a));

/**
 * M-09 2.2 · 7.1 «موظف مشي: الحساب يتقفل، والليدز بتاعته تتنقل بموافقة مديره»: why a request to move a leaver's
 * open work can't be made, or null. The leaver is stopped (or has a last working day); the work goes to someone
 * else whose account works; and there is a direct manager to approve it.
 */
export function handoverRefusal(h: { leaving: boolean; managerUserId: string | null; fromId: string; toId: string; toActive: boolean; pending: boolean }): string | null {
  if (!h.leaving) return "الحساب لسه شغال · وقّفه أو حدد آخر يوم شغل الأول";
  if (h.pending) return "فيه طلب نقل مستني موافقة المدير بالفعل";
  if (!h.managerUserId) return "مفيش مدير مباشر للموظف ده يوافق على النقل";
  if (h.toId === h.fromId) return "اختار حد تاني غير الموظف نفسه";
  if (!h.toActive) return "اللي هيستلم الشغل لازم حسابه يكون شغال";
  return null;
}
