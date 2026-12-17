/** M-01 · lead stages, the Qualified flag, the SLA clock, and round-robin routing by area. */
import { type WorkCalendar, PLACES_CALENDAR, dayStart, localDate, wallClockMinutesBetween, workingMinutesBetween } from "./business-time.ts";

/**
 * 14.5 (management meeting, 15 Nov): the stages in the client's order; «Follow up to / after Visit / Meeting» are gone
 * (their leads moved to Visit / Meeting by a migration). Hold stays: the stage picker still offers it.
 */
export const LEAD_STAGES = [
  "Fresh", "No Answer", "Interested", "Not Interested", "Visit", "Meeting", "Near to Close", "Done Deal", "Cancellation", "Hold",
] as const;
export type LeadStage = (typeof LEAD_STAGES)[number];

/**
 * Client, 2 Dec: the stage «Visit» reads «Showing» wherever a person sees it, like the dashboards' Showings. Display only:
 * the stored value, the API, the filters (`stage=Visit`) and the settings / KPI keys stay «Visit».
 */
export const stageLabel = (stage: string): string => (stage === "Visit" ? "Showing" : stage);

/**
 * «غيّر المرحلة» in the lead's window (client, 11 Nov): only these buttons, in this order, Hold and Cancellation in a
 * row under the rest. The other stages stay (old leads, the Visit / Meeting outcomes, the Kanban); they're just not
 * picked by hand from there any more. Client 10/12: Near to Close before Done Deal, the way a lead goes.
 */
export const STAGE_PICKER: { readonly main: readonly LeadStage[]; readonly side: readonly LeadStage[] } = {
  main: ["Fresh", "Interested", "Visit", "No Answer", "Meeting", "Near to Close", "Done Deal"],
  side: ["Hold", "Cancellation"],
};

/** The stages one picks by hand anywhere (the lead's window, the Kanban, the bulk bar), in their order. */
export const PICKABLE_STAGES: readonly LeadStage[] = [...STAGE_PICKER.main, ...STAGE_PICKER.side];
export const isPickableStage = (s: string): boolean => (PICKABLE_STAGES as readonly string[]).includes(s);

/**
 * Client 2/12 «الدان ديل معناه إنه بقى كلاينت»: a lead at Done Deal is a client now (its file on «العملاء والملاك»). It
 * leaves the leads page (list, tabs, tiles, exports) and isn't worked as a lead any more (SLA, Draft, rotation, idle
 * alerts); the record stays and opens by its link. What counts results (deals, funnels, KPIs) still counts it.
 */
export const isOpenLead = (stage: string): boolean => stage !== "Done Deal";
/** The stages a lead on the leads page can be on. */
export const LEAD_LIST_STAGES: readonly LeadStage[] = LEAD_STAGES.filter(isOpenLead);

/**
 * Client, 22 Nov (the list as she wrote it on 25 Nov): Cancellation isn't saved straight away; the salesperson picks one of these reasons (and may add a
 * comment). The reason is kept on the lead: «سبب الإلغاء» filters the leads by it.
 */
export const CANCEL_REASONS = ["Not Interested", "Low Budget", "Destination", "No Answer", "Rent Outside", "Buy Outside"] as const;
export type CancelReason = (typeof CANCEL_REASONS)[number];
export const needsCancelReason = (stage: string): boolean => stage === "Cancellation";

/**
 * Client 29/11 («تعتبر انها القاهرة الجديدة»): a lead that comes in with no area (bulk entry, an old-leads sheet with the
 * cell blank) is a New Cairo lead.
 */
export const DEFAULT_LEAD_AREA = "القاهرة الجديدة";
/** The lead's area as typed, or New Cairo when it's blank. */
export const leadAreaOrDefault = (area: string | null | undefined): string => area?.trim() || DEFAULT_LEAD_AREA;

/**
 * Client 2/12: «Safwat Deals» are the deals the owner handles himself with a salesperson attached; they're recorded
 * under that salesperson without the client's number. Every other channel's lead needs a mobile.
 */
export const SAFWAT_DEALS_CHANNEL = "Safwat Deals";
/** Client 17/12: a lead from the «Referral» channel names who referred the client — the form asks it, required. */
export const REFERRAL_CHANNEL = "Referral";
export const needsReferrer = (channel: string): boolean => channel === REFERRAL_CHANNEL;
export const leadNeedsPhone = (channel: string, whatsappUsername?: string | null): boolean => channel !== SAFWAT_DEALS_CHANNEL && !whatsappUsername?.trim();
/**
 * Client 10/12: a lead may come with only the client's WhatsApp username, no mobile yet; it is saved, and it shows
 * «ناقصه رقم الموبايل» (an Alarm on the lead) until a mobile is written.
 */
export const missingPhone = (l: { phones: readonly string[]; whatsappUsername: string | null }): boolean => !l.phones.length && !!l.whatsappUsername?.trim();

/**
 * The Kanban's lanes: the pickable stages in their order, then a lane of a stage no longer picked only while leads
 * are still in it (so none disappears); nothing can be dropped there.
 */
export function boardLanes<T extends { stage: string; total: number }>(lanes: readonly T[]): T[] {
  const by = new Map(lanes.map((l) => [l.stage, l]));
  const picked = PICKABLE_STAGES.flatMap((s) => (by.has(s) ? [by.get(s)!] : []));
  return [...picked, ...lanes.filter((l) => !isPickableStage(l.stage) && l.total > 0)];
}

/** The pipeline, in order (demo PIPE); the side stages (Not Interested, No Answer, Cancellation, Hold) aren't on it. */
export const LEAD_PIPELINE: readonly LeadStage[] = ["Fresh", "Interested", "Visit", "Meeting", "Near to Close", "Done Deal"];

/**
 * 14.5 · the stage tabs above the list, in this order (no «Qualified» tab any more); Interested opens Visit and
 * Meeting inside it.
 */
// client 17/12: each stage on its own (Interested no longer opens Showing and Meeting inside it), in the client's order
export const STAGE_TABS: readonly { readonly stage: LeadStage; readonly sub?: readonly LeadStage[] }[] = [
  { stage: "Fresh" }, { stage: "Interested" }, { stage: "Visit" }, { stage: "Meeting" }, { stage: "Near to Close" },
  { stage: "Hold" }, { stage: "No Answer" }, { stage: "Not Interested" }, { stage: "Cancellation" }, // no Done Deal: clients now (2/12)
];
/** Client 17/12: the stage cards over the leads list, in his order — Not Interested among them. */
export const STAGE_DASH: readonly LeadStage[] = STAGE_TABS.map((t) => t.stage);
/**
 * Client 17/12 «الكواليفايد»: the leads that are qualified now — at Interested, Showing, Meeting or Near to Close. The
 * «Qualified» tile counts them and, pressed, lists them.
 */
export const QUALIFIED_STAGES: readonly LeadStage[] = ["Interested", "Visit", "Meeting", "Near to Close"];

/** 14.6 · what the space is for: a new field on the lead, optional (older leads have none), and a filter. */
export const PROPERTY_TYPES = ["Commercial", "Residential", "Admin office"] as const;
export type PropertyType = (typeof PROPERTY_TYPES)[number];

/** Reaching any of these marks the lead Qualified for good (M-01 2.7, M-04 2.7). */
const QUALIFYING: ReadonlySet<LeadStage> = new Set(["Interested", "Visit", "Meeting", "Near to Close", "Done Deal"]);

export type VisitKind = "Visit" | "Meeting";

/**
 * Where a Visit / Meeting moves the lead by itself (1.9): to «Visit» / «Meeting» when it's booked (and when it's marked
 * Done, if it isn't there yet) — the «Follow up to …» stages are gone (14.5). Only forward along the pipeline: a lead
 * already further on (Near to Close) stays where it is, and null means «no move». A lead on a side stage
 * (No Answer, Hold…) joins the pipeline, as in the demo.
 */
export function visitStage(current: LeadStage, kind: VisitKind): LeadStage | null {
  const to: LeadStage = kind;
  const at = LEAD_PIPELINE.indexOf(current);
  return at >= 0 && LEAD_PIPELINE.indexOf(to) <= at ? null : to;
}

/**
 * Qualified is sticky: once true it never goes back. Cancellation and Hold count only if the lead
 * had already been Interested (Q8) — i.e. only if it was already qualified.
 */
export function isQualifiedAfter(wasQualified: boolean, next: LeadStage): boolean {
  return wasQualified || QUALIFYING.has(next);
}

/** Who a new lead goes to. `to` is an Employee id; "route" means the area's round-robin (Q1). */
export type LeadPlacement =
  | { readonly kind: "hand"; readonly to: string }      // Operations picked the salesperson: uses up their turn (Q2)
  | { readonly kind: "telesales"; readonly to: string } // Telesales keeps it to call herself: no SLA until it leaves her
  | { readonly kind: "own"; readonly to: string }       // a salesperson's own lead stays theirs (Q3)
  | { readonly kind: "route" };

/**
 * Where a new lead goes (M-01 · answers-telesales-voice): Telesales chooses «يفضل عندي» (keep) or «التوزيع»;
 * a lead she sends to routing must not stay hers, so unlike a salesperson her lead isn't kept by default.
 */
export function placeNewLead(
  by: { readonly employeeId: string | null; readonly isTelesales: boolean; readonly ownScope: boolean },
  choice: { readonly assignToId?: string | undefined; readonly keep?: boolean | undefined },
): LeadPlacement {
  if (choice.assignToId) return { kind: "hand", to: choice.assignToId };
  if (by.isTelesales) return choice.keep && by.employeeId ? { kind: "telesales", to: by.employeeId } : { kind: "route" };
  if (by.ownScope && by.employeeId) return { kind: "own", to: by.employeeId };
  return { kind: "route" };
}

export interface SlaRules {
  /** working minutes before the Team Leader is warned / the lead is pulled (2h30 / 3h) */
  readonly warnAfter: number;
  readonly pullAfter: number;
  /** on official holidays the clock is wall-clock: warn 22h, pull 24h */
  readonly holidayWarnAfter: number;
  readonly holidayPullAfter: number;
}
export const DEFAULT_SLA: SlaRules = { warnAfter: 150, pullAfter: 180, holidayWarnAfter: 22 * 60, holidayPullAfter: 24 * 60 };

export type SlaLevel = "ok" | "warn" | "pull";
export interface SlaState { readonly level: SlaLevel; readonly elapsed: number; readonly minutesLeft: number }

/**
 * Where a fresh lead stands on its SLA clock, counted from when it reached the salesperson (Q4).
 * Returns null when the clock doesn't apply (already touched, not Fresh, or owned by Telesales).
 */
export function leadSla(
  lead: { stage: LeadStage; touched: boolean; ownedByTelesales: boolean; assignedAt: Date },
  now: Date,
  opts: { holidayMode: boolean; rules?: SlaRules; calendar?: WorkCalendar } = { holidayMode: false },
): SlaState | null {
  if (lead.stage !== "Fresh" || lead.touched || lead.ownedByTelesales) return null;
  const r = opts.rules ?? DEFAULT_SLA;
  const cal = opts.calendar ?? PLACES_CALENDAR;
  const elapsed = opts.holidayMode ? wallClockMinutesBetween(holidayClockStart(lead.assignedAt, now, cal), now) : workingMinutesBetween(lead.assignedAt, now, cal);
  const warn = opts.holidayMode ? r.holidayWarnAfter : r.warnAfter;
  const pull = opts.holidayMode ? r.holidayPullAfter : r.pullAfter;
  const level: SlaLevel = elapsed >= pull ? "pull" : elapsed >= warn ? "warn" : "ok";
  return { level, elapsed, minutesLeft: Math.max(0, pull - elapsed) };
}

/**
 * The holiday clock is for «ليد دخل يوم إجازة» (M-01 Q4): it counts from the assignment or from the start of the run of
 * official holidays `now` is in, whichever is later, so a lead from the last working evening isn't pulled at midnight.
 * A calendar that doesn't list today as a holiday keeps the assignment.
 */
function holidayClockStart(assignedAt: Date, now: Date, cal: WorkCalendar): Date {
  let day = localDate(now, cal);
  if (!cal.holidays.has(day)) return assignedAt;
  const before = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  for (let n = 0; n < 366 && cal.holidays.has(before(day)); n++) day = before(day);
  const start = dayStart(day, cal);
  return start > assignedAt ? start : assignedAt;
}

/** What the list and the Kanban show (demo: the SLA bar and the card colour): the clock plus how far along it is. */
export interface SlaView extends SlaState { readonly pct: number }

export function slaView(
  lead: Parameters<typeof leadSla>[0],
  now: Date,
  opts: { holidayMode: boolean; rules?: SlaRules; calendar?: WorkCalendar } = { holidayMode: false },
): SlaView | null {
  const s = leadSla(lead, now, opts);
  if (!s) return null;
  const r = opts.rules ?? DEFAULT_SLA;
  const pull = opts.holidayMode ? r.holidayPullAfter : r.pullAfter;
  return { ...s, pct: Math.min(100, Math.round((s.elapsed / pull) * 100)) };
}

/**
 * Round-robin routing per area (Q1–Q3). Each area has its own ordered list of salespeople and its own cursor.
 * When Operations hands a lead to someone by hand, that person's next turn is skipped (Q2).
 * State is plain data so it can be persisted between requests; the class only holds the rules.
 */
export interface RoutingState { cursor: Record<string, number>; skipTurns: Record<string, number>; day?: string }

/**
 * 1.23: each day's rotation starts from the top of that day's order («أول واحد بصم بياخد أول ليد»); skipped turns carry
 * over. Never back a day: a job whose clock is behind (a tick that started before midnight) keeps the newer day's turns.
 */
export const routingForDay = (s: RoutingState, day: string): RoutingState => (s.day !== undefined && s.day >= day ? s : { ...s, cursor: {}, day });

export class LeadRouter {
  readonly #state: RoutingState;

  constructor(state: RoutingState = { cursor: {}, skipTurns: {} }) {
    this.#state = state;
  }

  /**
   * The next salesperson for `area`, or null when nobody covers it. Never loops forever. `except` (the one an SLA /
   * No Answer pull takes the lead from) is passed over in place, inside the same pool a new lead sees: the cursor is a
   * position in that pool, so a shorter pool would point it at someone else and skip one person while doubling another.
   */
  next(area: string, pool: readonly string[], except: string | null = null): string | null {
    const others = pool.filter((id) => id !== except);
    if (others.length === 0) return null;
    for (let tries = 0; tries < pool.length * 2; tries++) {
      const i = (this.#state.cursor[area] ?? 0) % pool.length;
      const id = pool[i]!;
      this.#state.cursor[area] = i + 1;
      if (id === except) continue;
      const skips = this.#state.skipTurns[id] ?? 0;
      if (skips > 0) { this.#state.skipTurns[id] = skips - 1; continue; }
      return id;
    }
    return others[0]!;
  }

  /** A hand assignment uses up the person's next turn in the rotation. */
  assignedByHand(salesId: string): void {
    this.#state.skipTurns[salesId] = (this.#state.skipTurns[salesId] ?? 0) + 1;
  }

  snapshot(): RoutingState {
    return structuredClone(this.#state);
  }
}

/**
 * Client 17/12: a sale team and a rent team. A salesperson works «sale» leads only, «rent» only, or (not set) both; a
 * Rent lead goes to the area's rent people, Resale · Primary · Income to its sale people. Each line keeps its own turn
 * in the area (routeKey), so one line never skips or doubles someone in the other.
 */
export type LeadLine = "sale" | "rent";
export type SalesLines = Record<string, LeadLine>;
export const lineOf = (type: string): LeadLine => (type === "Rent" ? "rent" : "sale");
export const takesLine = (lines: SalesLines, employeeId: string, line: LeadLine): boolean => !lines[employeeId] || lines[employeeId] === line;
export const routeKey = (area: string, line: LeadLine): string => `${area}|${line}`;

/** Who covers each area (M-01 Q1: «هيتوزع على الناس اللي متحدده للـ area دي بس»), in the order they rotate. */
export type AreaRouting = Record<string, string[]>;

/**
 * Ticking / unticking a salesperson for an area (1.12, the demo's areas × salespeople table): someone added goes to
 * the end of that area's rotation, someone removed leaves it; the others keep their order. Never twice.
 */
export function setAreaMember(routing: AreaRouting, area: string, employeeId: string, on: boolean): AreaRouting {
  const pool = (routing[area] ?? []).filter((id) => id !== employeeId);
  return { ...routing, [area]: on ? [...pool, employeeId] : pool };
}

/** Bulk upload (Telesales → Operations approval): spread `count` numbers over today's salespeople in order. */
export function distributeEvenly(count: number, salespeople: readonly string[]): Map<string, number> {
  const out = new Map<string, number>();
  if (salespeople.length === 0) return out;
  const base = Math.floor(count / salespeople.length);
  salespeople.forEach((id, i) => out.set(id, base + (i < count % salespeople.length ? 1 : 0)));
  return out;
}

/** What Operations compares when a lead comes in twice (demo «عميل مكرر»): the label is the table's first column. */
export const DUPLICATE_FIELDS = [["name", "الاسم"], ["area", "Area"], ["type", "Type"], ["space", "Space"], ["budget", "Budget"]] as const;
export type DuplicateField = (typeof DUPLICATE_FIELDS)[number][0];
export type DuplicateChoice = Partial<Record<DuplicateField | "channel", "old" | "new">>;

/** The facts both sides have. Budget stays a decimal string: nothing is computed on it here. */
export interface LeadFacts {
  readonly name: string; readonly area: string; readonly type: string; readonly space: number | null; readonly budget: string | null;
  readonly channel: string; readonly campaignId: string | null; readonly phones: readonly string[];
}

/**
 * Operations' decision on a duplicate (M-01 Q7): for each field the existing value stays unless «new» is chosen,
 * the channel (with its campaign) that gets the credit likewise, and the mobiles of both are kept, once each.
 * Returns only what changes, and the labels of what was taken from the new entry (for the Activity line).
 */
export function mergeDuplicate(existing: LeadFacts, incoming: LeadFacts, choice: DuplicateChoice): { changes: Partial<LeadFacts>; took: string[] } {
  const changes: { -readonly [K in keyof LeadFacts]?: LeadFacts[K] } = {};
  const took: string[] = [];
  for (const [field, label] of DUPLICATE_FIELDS) {
    if (choice[field] === "new" && incoming[field] !== existing[field]) {
      (changes as Record<string, unknown>)[field] = incoming[field];
      took.push(label);
    }
  }
  if (choice.channel === "new" && (incoming.channel !== existing.channel || incoming.campaignId !== existing.campaignId)) {
    changes.channel = incoming.channel;
    changes.campaignId = incoming.campaignId;
    took.push("الـ channel");
  }
  const phones = [...new Set([...existing.phones, ...incoming.phones])];
  if (phones.length !== existing.phones.length) changes.phones = phones;
  return { changes, took };
}

/**
 * The lead's «Logs» tab (client meeting, 4 Nov · task 1.25): the admin always sees it, plus the roles the admin
 * picks in the settings (`leadLogRoles`). Anyone else doesn't get the tab at all.
 */
export const LOG_ADMIN_ROLE = "admin";
export function canSeeLeadLogs(roles: readonly string[], allowedRoles: readonly string[]): boolean {
  return roles.includes(LOG_ADMIN_ROLE) || roles.some((r) => allowedRoles.includes(r));
}

/**
 * 1.33 · M-01 (Team Leader: «يقدر يسجّل على ليد معيّن حاجة محتاجينها»): who writes the note on a lead — the Team
 * Leader, and above him the Sales Director and the admin (demo leads.js: tl · salesdir · admin). The salesperson reads it.
 */
const TL_NOTE_ROLES: ReadonlySet<string> = new Set(["tl", "salesdir", "admin"]);
export const writesTlNote = (roles: readonly string[]): boolean => roles.some((r) => TL_NOTE_ROLES.has(r));

/** It stays on the salesperson's «مهامي النهارده» until they open the lead after it was written. */
export const tlNoteUnseen = (l: { readonly tlNote: string | null; readonly tlNoteAt: Date | null; readonly tlNoteSeenAt: Date | null }): boolean =>
  !!l.tlNote && !!l.tlNoteAt && (!l.tlNoteSeenAt || l.tlNoteSeenAt < l.tlNoteAt);
