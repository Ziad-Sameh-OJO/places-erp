import { z } from "zod";
import { ALL_DASH_CARDS, ATTENDANCE_MARKS, DASHBOARD_LAYOUTS, DASH_PERIODS, DASH_SIZES, type AreaGroup } from "@places/domain";
import { CalendarDay } from "./common.ts";
import { PeriodQuery } from "./period.ts";
import type { PenaltyView } from "./hr.ts";
import type { PurchaseView } from "./procurement.ts";
import type { TodayLine } from "./home.ts";
import type { LeadTodayItem } from "./leads.ts";

/**
 * 14.1–14.3 · the dashboards. Read only: every number comes from the module that owns it, in the caller's scope, and
 * links to that module's page with the filter already set. Money is a decimal string; a section the person may not
 * see is null.
 */
export const DashboardLayout = z.enum(DASHBOARD_LAYOUTS);
export type DashboardLayout = z.infer<typeof DashboardLayout>;
export interface DashboardLayoutView { layout: DashboardLayout; /** 14.1: the first page after signing in */ landing: "/dashboard" | "/" }

/** A target bar: achieved out of goal; percent null = no goal set. */
export interface TargetBar { goal: string; achieved: string; percent: number | null }
export interface StageCount { stage: string; count: number }
export interface DashPerson { employeeId: string; userId: string; name: string; percent: number | null; achieved: string }

/** The smaller dashboard of a role (14.1): the person's own numbers, in his scope. */
export interface MyDashboard {
  day: string;
  today: { leads: number; visits: number; meetings: number };
  stages: StageCount[];
  /** null = not a salesperson (no target of his own) */
  targets: { month: TargetBar; quarter: TargetBar } | null;
}

/** 14.2 · a click on a person: his Showings, Meetings and target for the week, the month and the quarter. */
export interface PersonPerformance {
  employeeId: string; name: string; team: string | null;
  periods: { key: "week" | "month" | "quarter"; from: string; to: string; visits: number; meetings: number; target: TargetBar | null }[];
}

/**
 * Ahmed Islam's one-page dashboard (client 29/11: Safwat's too). The period: today, this week, a month (`month=2026-11`),
 * a quarter (`year=&quarter=`), a year (`year=`) or «من / إلى» (`from=&to=`); nothing picked = the current one.
 */
export const AhmedQuery = PeriodQuery.extend({
  period: z.enum(DASH_PERIODS).default("today"),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "الشهر لازم يبقى YYYY-MM").optional(),
  from: CalendarDay.optional(),
  to: CalendarDay.optional(),
  /** the target card's quarter ("2026-Q4"); its year is the year gauge's. Default: the period's quarter */
  tq: z.string().regex(/^\d{4}-Q[1-4]$/, "الربع غلط").optional(),
})
  .refine((q) => (q.period === "year" ? !q.quarter : !q.year === !q.quarter), { message: "اختار السنة والربع مع بعض", path: ["quarter"] })
  .refine((q) => q.period !== "range" || (!!q.from && !!q.to && q.from <= q.to), { message: "اختار «من» و«إلى»، و«إلى» مش قبل «من»", path: ["to"] });
export type AhmedQuery = z.infer<typeof AhmedQuery>;

/**
 * client 2/12 «رتّب الداشبورد»: PUT /dashboard/my-layout, every card of his page once, in the order shown (GET returns
 * the same, merged with his page's cards). `people`: «Team tasks»' filter on Nancy's page (user ids; [] = everyone);
 * left out = unchanged.
 */
export const MyDashLayout = z.object({
  cards: z.array(z.object({ id: z.enum(ALL_DASH_CARDS), size: z.enum(DASH_SIZES).nullable(), hidden: z.boolean() })).max(ALL_DASH_CARDS.length)
    .refine((cs) => new Set(cs.map((c) => c.id)).size === cs.length, "كل كارت مرة واحدة"),
  people: z.array(z.string().min(1).max(40)).max(200).optional(),
});
export type MyDashLayout = z.infer<typeof MyDashLayout>;

/** A number of the period and the same number for the previous comparable one (the arrow). Money as a decimal string. */
export interface Compared<T = number> { now: T; before: T }
export interface RentSale { rent: number; sale: number }
export interface FunnelStep { stage: string; count: number; /** % of this stage's count the next stage has; null = last or nothing */ next: number | null }
/** client 29/11: Rent's leads or Sale's (Resale, Primary, Income) that came in the period, by their stage now, and their total (the archive left out). */
export interface Funnel { total: number; steps: FunnelStep[] }
export interface PacedBar extends TargetBar {
  /** «المفروض نكون هنا النهارده»; "" = hidden or no goal */
  expected: string;
  /** «محتاجين X في اليوم»; null = reached, ended, hidden or no goal */
  perDay: string | null;
}
/**
 * The teams' table (client 2/12), by the period: Deals, Showings, Meetings, the units brought into the inventory
 * (Unit.agentId), Farming & Approach done, the leads held now (by «إجمالي الليدز»'s rule), «Open requests» = tickets he
 * opened and still open (now, not by the period), calls logged, and
 * late days without an Excuse (null = may not see HR).
 */
export interface TeamCounts { deals: number; visits: number; meetings: number; inventory: number; farming: number; leads: number; requests: number; calls: number; late: number | null }
export type TeamCount = keyof TeamCounts;
/** «% KPIs» (client 2/12): his KPI card score for the teams' quarter; a team's = its people's averaged (domain teamKpi). null = no card / no access */
export interface AhmedPerson extends DashPerson, TeamCounts { kpi: number | null }
export interface AhmedTeam extends TeamCounts { tlId: string; tl: string; team: string | null; percent: number | null; kpi: number | null; members: AhmedPerson[] }
/**
 * One line of an «محتاج انتباهك» list: what it is, a detail (codes, days, amounts), the page that opens it, and for a
 * pulled lead the salesperson it left and the one it went to, for a late arrival his minutes, for a block of leads
 * (client 29/11 «Block leads») how many leads and who handed them.
 */
export interface AttentionItem { text: string; sub: string; href: string; move?: { from: string; to: string }; minutes?: number; block?: { leads: number; by: string } }
export const ATTENTION_KEYS = ["sla", "nearClose", "idle", "installments", "threshold", "bigDeals", "late", "pulled", "blocks", "budget", "units", "tasks", "tickets", "thresholdWarn", "idleDay", "dealRest"] as const;
/**
 * «محتاج انتباهك» (client 29/11): each line a count and either the page behind it (`href`) or its list (`items`, opened
 * on the dashboard, the first 100). A line the person may not see is left out.
 */
export interface AttentionLine { key: (typeof ATTENTION_KEYS)[number]; count: number; href: string | null; items: AttentionItem[] | null }
/** An installment still expected: what's left on it, from which day, and its state (late = overdue). */
export interface ExpectedInstallment { contractId: string; code: string; client: string; amount: string; currency: "EGP" | "USD"; dueOn: string; state: "due" | "partial" | "late" }
export interface RankedSales { employeeId: string; userId: string; name: string; achieved: string; goal: string; percent: number | null }

export interface SalesIncomeMoney { hold: string; total: string; commissions: string; salaries: string; rewards: string }
export interface SalesIncomeRow extends SalesIncomeMoney { employeeId: string; name: string }

export interface AhmedDashboard {
  period: (typeof DASH_PERIODS)[number];
  /** Cairo days of the period so far (both included), the teams' quarter, the target card's quarter and its year */
  from: string; to: string; quarter: string; targetQuarter: string; year: string;
  strip: {
    visits: Compared; meetings: Compared; leads: Compared;
    /** client 2/12: the period's Done Deals and units added, «Rent X · Sale Y» (Sale = Resale + Primary + Income) of the period's */
    doneDeals: Compared & RentSale; units: Compared & RentSale;
    /** the commission that came in (the deals' payments); null = may not see finance */
    collected: Compared<string> | null;
    /** client 2/12: what left the safes in the period («مصروفات النهارده» over the period); null = may not see finance */
    expenses: Compared<string> | null;
    /**
     * client 2/12: the company's totals now, whatever the period: every lead on the list (one with no type yet is in
     * the total only; none waiting in the Draft Admin or the Taken back), every Done Deal ever (not rejected or cancelled).
     */
    company: {
      leads: RentSale & { total: number }; deals: RentSale & { total: number };
      /** client 2/12 «Seats»: the m² of every Seats row now, and by its status (none = in the total only); null = may not open the Seats grid */
      seats: { total: number; available: number; rented: number } | null;
    } | null;
    /**
     * client 2/12, by the period: the Approach / Farming activities done (11.13); under them, now only: the leads opened
     * by the sales themselves or by Telesales (`requests`), and the units added with the salesperson who brought them
     * (`units`). null (and `company` null) = the Team Leader's page, which shows its own six numbers only.
     */
    approach: (Compared & { requests: number }) | null; farming: (Compared & { units: number }) | null;
    /** client 29/11: the leads in Near to Close now (not by the period) */
    nearClose: number;
    /** client 29/11: today's money into and out of the safes, whatever the period; null = may not see finance */
    today: { received: string; paid: string } | null;
  };
  funnels: { rent: Funnel; sale: Funnel };
  /** what the company must make in the year, and in the quarter picked on the card (management, 22 Nov) */
  /** client 2/12: null `year` on the Team Leader's page (his team's quarter only) */
  targets: { year: PacedBar | null; quarter: PacedBar };
  teams: AhmedTeam[];
  /** client 29/11: every salesperson by the money he brought in, always the current quarter (not the period) */
  ranking: { quarter: string; rows: RankedSales[] };
  /**
   * client 2/12 «دخل السيلز»: the ranking's people in its order, money as decimal strings: `hold` = commission owed to
   * him now (his 21103 balance), the rest paid in the period (by the voucher's day): `total` = commissions + salaries +
   * rewards. null = may not see finance's amounts.
   */
  income: { rows: SalesIncomeRow[]; total: SalesIncomeMoney } | null;
  /** client 29/11 «التحصيل»: the installments expected in the period, overdue first; null = may not see the installments */
  collections: ExpectedInstallment[] | null;
  attention: AttentionLine[];
  /** the Near to Close line's days (setting dashboardStaleNearClose) */
  staleDays: number;
  /**
   * null = may not see the contracts' installments. `collected` and `due` are the period's, in pounds (the dollar
   * contracts' apart in `usd`, client 29/11: never added to pounds); `nextWeek` the next 7 days.
   */
  money: { collected: string; due: string; receivables: string | null; nextWeek: { count: number; amount: string }; usd: { due: string; nextWeek: string } | null } | null;
  /**
   * client 29/11: the balances now, whatever the period; null = may not see finance. `company`: the safes, banks and
   * wallets (not «حساب لله»); `usd`: null = the chart has no dollar account yet; `custody`: the Office Manager's and Procurement's people.
   */
  balances: { company: string; usd: string | null; charity: string | null; custody: { name: string; balance: string }[] } | null;
  /** client 29/11 «السلف»: every employee with an open advance; null = may not see finance */
  advances: { name: string; balance: string }[] | null;
  /**
   * client 2/12 «المشتريات»: what procurement bought in the period (settled — «اتسوّى» — by its day, posted or not), the
   * total and the count of all of them, the newest 100; null = may not see procurement. A hidden «المبلغ»: total "".
   */
  purchases: { total: string; count: number; items: PurchaseView[] } | null;
  /**
   * client 2/12 «الجزاءات»: the penalties given in the period (by their day), approved or still waiting for HR — not the
   * rejected — and the total of their deductions; null = may not see HR. A hidden «قيمة الخصم»: total "".
   */
  penalties: { total: string; items: PenaltyView[] } | null;
  /** client 29/11: the period's units added, rented and sold, never added together; null = may not see the inventory */
  inventory: {
    added: number; rented: number; sold: number;
    /** client 2/12: the period's new units by area group (domain UNIT_AREA_GROUPS), Rent's and Sale's apart; «other» only when some */
    byArea: Record<"rent" | "sale", { rows: { group: AreaGroup; count: number }[]; total: number }>;
  } | null;
  marketing: {
    /** the period's leads by channel, most first */
    channels: { channel: string; leads: number }[];
    /** client 29/11 «عدد الإعلانات»: what marketing typed for the period, by channel, most first */
    ads: { channel: string; count: number }[];
    live: { id: string; name: string }[]; off: { id: string; name: string }[];
  } | null;
}

/** One line of a field list (client 2/12, Nancy): when · the salesperson · the company (Farming: the place); `href` null = nothing to open. */
/** `status` (client 10/12, a Showing / Meeting): «pending» until the salesperson presses Done, then «done»; Farming has none. */
export interface FieldLine { id: string; at: string; who: string; what: string; href: string | null; status?: "pending" | "done" }
export interface FieldList { count: number; items: FieldLine[] }
/** «Team tasks»: a task or a ticket of the person's, today. */
export interface TeamTaskLine { id: string; text: string; done: boolean; late: boolean; href: string }
/**
 * client 10/12 (Nancy) · a request still open in a «Team tasks» box: `on` = it waits on this person, else they sent it.
 * `ref` is what it is about (TK-12 · title, PR-3 · item, a lead, a day); the web words the kind.
 */
export const TEAM_REQUEST_KINDS = ["ticket", "leave", "excuse", "purchase", "paper", "callSheet", "company", "tag"] as const;
export interface TeamRequestLine { id: string; kind: (typeof TEAM_REQUEST_KINDS)[number]; ref: string; on: boolean; at: string; href: string }
/**
 * client 14/12 (Nancy) · what waits on the person now — approvals and tasks — as their own «مهامي النهارده» has it:
 * the modules' lines, the leads' lines, and how many duplicate clients wait for their decision (Operations).
 */
export interface TeamWaiting { today: TodayLine[]; leads: LeadTodayItem[]; duplicates: number }
/** «اللوجز»: one thing done in the system today (domain auditLine: Arabic words with their pairs in the server catalog). */
export interface TeamLogLine { at: string; verb: string; noun: string; ref: string | null }

/**
 * client 2/12 «Nancy Dashboard»: what her page adds to Ahmed's (GET /dashboard/office, the same period parameters).
 * `attendance` and `team` are today's whatever the period; the field lists follow the period.
 */
export interface OfficeDashboard {
  attendance: {
    day: string; working: boolean;
    people: { employeeId: string; name: string; department: string; mark: (typeof ATTENDANCE_MARKS)[number]; checkIn: string | null; lateMinutes: number }[];
  };
  /** the back office (domain isBackOffice), each with his KPI % this quarter (null = no card), today's tasks and tickets, today's actions newest first */
  team: { userId: string; employeeId: string; name: string; kpi: number | null; tasks: TeamTaskLine[]; requests: TeamRequestLine[]; logs: TeamLogLine[]; waiting: TeamWaiting }[];
  /** the people picked on «Team tasks» (user ids; [] = everyone) */
  people: string[];
  visits: FieldList; meetings: FieldList; farming: FieldList;
  /** «محتاج انتباهك» on her page: anyone's open tasks past their day, the tickets past their SLA */
  attention: AttentionLine[];
}

/**
 * client 2/12 «طلبات مستنية موافقتك»: a leave (any type, «شغل من بره» and «عذر غياب» too) or an Excuse of his team
 * waiting for the Team Leader's own decision. Decided with the hr endpoints (`/hr/leaves/:id/approve|reject`,
 * `/hr/excuses/:id/approve|reject`), which check whose turn it is.
 */
export interface TlApproval {
  kind: "leave" | "excuse"; id: string; name: string;
  /** the leave's type; an Excuse's is «Excuse #n» */
  type: string; from: string; to: string; days: number | null; reason: string | null;
}

/**
 * client 2/12 «داشبورد التيم ليدر» (GET /dashboard/tl, the owners' period parameters): the owners' page with the Team
 * Leader's own team only (him and his people, data scope «team»), the year gauge left out, plus today's attendance of
 * his team, the requests waiting for him, and his people's Showings / Meetings / Farming lists.
 */
export interface TlDashboard extends AhmedDashboard {
  attendance: OfficeDashboard["attendance"];
  approvals: TlApproval[];
  /** client 2/12: the period's Showings / Meetings / Farming his people did, as on Nancy's page */
  visits: FieldList; meetings: FieldList; farming: FieldList;
}

/** client 2/12: PUT /access/users/:id/dashboard — the dashboard picked for the person; null = his role's default (a TL gets «tl»). */
export const UserDashboardInput = z.object({ dashboard: z.enum(DASHBOARD_LAYOUTS).nullable() });
export type UserDashboardInput = z.infer<typeof UserDashboardInput>;

/** client 29/11 · «عدد الإعلانات»: the ads that ran on a channel on a day (a week's or a month's total goes on its first day). */
export const AdCountInput = z.object({
  day: CalendarDay,
  channel: z.string().trim().min(1, "اختار الـ Channel").max(80),
  count: z.coerce.number().int("العدد رقم صحيح").min(0, "العدد مش أقل من صفر").max(100_000),
});
export type AdCountInput = z.infer<typeof AdCountInput>;
export const AdCountsQuery = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "الشهر لازم يبقى YYYY-MM") });
export type AdCountsQuery = z.infer<typeof AdCountsQuery>;
export interface AdCountRow { id: string; day: string; channel: string; count: number }
