import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { MyDashLayout } from "@places/contracts";
import type {
  AhmedDashboard, AhmedPerson, AhmedQuery, FieldList, OfficeDashboard, TeamCount, AttentionItem, AttentionLine, DashboardLayoutView, Funnel, MyDashboard, PacedBar, PersonPerformance, StageCount, TargetBar, TlDashboard, TeamRequestLine,
} from "@places/contracts";
import {
  CHARITY_ACCOUNT, CLIENTS_PARENT, USD_SAFE_ACCOUNT, incomeTotals, salesIncome, type SalesIncome, DASHBOARD_CUSTODY_ROLES, DASHBOARD_STAGES, FUNNEL_STAGES, IDLE_LEAD_DAYS, IDLE_SKIPPED_STAGES, budgetBroken, comparisonWindows,
  dashboardLayout, dashboardPeriods, dayStart, dueSoonEnd, fromDecimal, funnelOf, funnelSteps, isCampaignLive, lateWithoutExcuse, leadBlocks, mergeDashLayout, localDate, monthBounds,
  opensOnDashboard, overdueFirst, periodId, quarterBounds, quarterDays, quarterMonths, quarterOfDay, quartersBetween, rankByAchieved, rentSale, targetPace, teamKpi, targetProgress, unitsByArea,
  teamProgress, toDecimal, AUDIT_NOT_WORK, OPEN_TICKET_STATUSES, attendanceMark, auditLine, dashCardsOf, isBackOffice, isTaskLate, isTicketLate, isWorkingDay, onTeam, taskKind, thresholdWarning, tlIdleSince, type DashPick, type ModuleKey, type Piasters, type Window, type WorkCalendar,
} from "@places/domain";
import { LeadsService } from "../leads/leads.service";
import { AdCountsService } from "../marketing/ad-counts.service";
import { ContractsService } from "../contracts/contracts.service";
import { SettingsService } from "../settings/settings.service";
import { BusinessTimeService } from "../../core/business-time/business-time.service";
import type { CurrentUser } from "../../core/auth/current-user.decorator";
import { leadScope } from "../leads/lead-scope";
import { KpisService } from "../kpis/kpis.service";
import { TargetsService } from "../kpis/targets.service";
import { InventoryService } from "../inventory/inventory.service";
import { LedgerService } from "../finance/ledger.service";
import { VouchersService } from "../finance/vouchers.service";
import { PurchasesService } from "../procurement/purchases.service";
import { PeopleCareService } from "../hr/people-care.service";
import { LeavesService } from "../hr/leaves.service";
import { ExcusesService } from "../hr/excuses.service";
import { SheetsService } from "../sheets/sheets.service";
import { DashboardRepository } from "./dashboard.repository";
import { TeamTodayService } from "./team-today.service";
import { homePartOpen } from "./home-parts";

type Figure = Awaited<ReturnType<TargetsService["rangeFigures"]>>[number];
const DAY = 86_400_000;
const toDb = (stage: string) => stage.toUpperCase().replace(/ /g, "_");
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
/** «أقساط متأخرة»: every installment overdue, however old. */
const taskText = (t: { kind: string; title: string | null; unit: { code: string } | null }) => [t.title ?? taskKind(t.kind)?.label ?? t.kind, t.unit?.code].filter(Boolean).join(" · ");
/** A field list left out (its card closed: client 16/12). */
const NO_FIELD: FieldList = { count: 0, items: [] };
const EVER = "2000-01-01";
/** client 2/12: the cards the TL's page shows for his team whatever his module grants (never finance, procurement, marketing). */
const TL_SEES: readonly ModuleKey[] = ["leads", "deals", "contracts", "inventory", "hr", "kpis"];

/**
 * 14.1–14.3 · the dashboards: read only, each number from the module that owns it and in the caller's scope. A section
 * needing a module the person may not see comes back null (the endpoint's own grant doesn't open the others).
 */
@Injectable()
export class DashboardService {
  constructor(
    private readonly repo: DashboardRepository,
    private readonly time: BusinessTimeService,
    private readonly targets: TargetsService,
    private readonly kpis: KpisService,
    private readonly inventory: InventoryService,
    private readonly ledger: LedgerService,
    private readonly vouchers: VouchersService,
    private readonly leads: LeadsService,
    private readonly ads: AdCountsService,
    private readonly contracts: ContractsService,
    private readonly settings: SettingsService,
    private readonly purchases: PurchasesService,
    private readonly care: PeopleCareService,
    private readonly sheets: SheetsService,
    private readonly teamToday: TeamTodayService,
    private readonly leaves: LeavesService,
    private readonly excuses: ExcusesService,
  ) {}

  async layout(me: CurrentUser): Promise<DashboardLayoutView> {
    const layout = dashboardLayout(await this.repo.layoutOf(me.id), { reportsView: me.grants.can("reports", "view"), scope: me.grants.scope, roles: me.roles });
    return { layout, landing: opensOnDashboard(layout) ? "/dashboard" : "/" };
  }

  /** client 2/12 «رتّب الداشبورد»: his own arrangement, with the cards added since at the end (a personal preference: not audited). */
  async myCards(me: CurrentUser): Promise<MyDashLayout> {
    const [stored, cards, people] = await Promise.all([this.repo.layoutOf(me.id), this.repo.cardsOf(me.id), this.repo.peopleOf(me.id)]);
    const saved = MyDashLayout.shape.cards.safeParse(cards); // a stored layout from an older release may not parse: start over
    // client 2/12: Nancy's page has its own cards (attendance, team tasks…); a card of the other page is dropped
    const layout = dashboardLayout(stored, { reportsView: me.grants.can("reports", "view"), scope: me.grants.scope, roles: me.roles });
    return { cards: mergeDashLayout(saved.success ? saved.data : null, dashCardsOf(layout)), people };
  }

  async setMyCards(me: CurrentUser, b: MyDashLayout): Promise<MyDashLayout> {
    await this.repo.setCards(me.id, b.cards, b.people);
    return this.myCards(me);
  }

  /**
   * client 2/12 «Nancy Dashboard»: what the Office Manager's page adds to Ahmed's — today's attendance, a box per
   * back-office person (KPI % this quarter, today's tasks and tickets, today's actions), the period's Showings / Meetings
   * / Farming as lists, and the late tasks and tickets for «محتاج انتباهك». The dashboard is the management page: it
   * shows these whatever her own grants on HR or the tasks (read only, the names and the marks; no amounts).
   */
  async office(me: CurrentUser, q: AhmedQuery, now = new Date()): Promise<OfficeDashboard> {
    wholeCompany(me);
    const cal = await this.time.calendar(), today = localDate(now, cal), since = dayStart(today, cal);
    const { current: cur } = comparisonWindows(q.period, now, cal, pickOf(q));
    // client 16/12 (Nancy): each card is a part of «home»; a closed one's data is left out
    const officeOpen = homePartOpen(me, "dashOffice");
    if (!officeOpen) {
      return {
        attendance: { day: today, working: isWorkingDay(today, cal), people: [] }, team: [], people: await this.repo.peopleOf(me.id),
        visits: NO_FIELD, meetings: NO_FIELD, farming: NO_FIELD, attention: homePartOpen(me, "dashAttention") ? await this.officeAttention(today, now, cal) : [],
      };
    }
    const [staff, [rows, excuses], onLeave, people, field, [lateCount, lateTasks], open, kpiBoard] = await Promise.all([
      this.repo.staff(), this.repo.attendanceOn(today), this.leaves.employeesOnLeave(today), this.repo.peopleOf(me.id),
      this.fieldLists(cur), this.repo.lateTasks(today), this.repo.openTickets(),
      me.grants.can("kpis", "view") && homePartOpen(me, "dashKpis") ? this.kpis.board(me, "all", quarterOfDay(today)).catch(() => null) : null,
    ]);
    const roles = (u: (typeof staff)[number]) => u.roles.map((r) => r.role.key);
    const attendance = attendanceOf(staff, rows, excuses, onLeave, isWorkingDay(today, cal));

    const office = staff.filter((u) => isBackOffice(roles(u))), ids = office.map((u) => u.id);
    const [tasks, tickets, logs, names, requests, waiting] = await Promise.all([
      this.repo.tasksOf(ids, today, since), this.repo.ticketsOf(ids, since), this.repo.logsOf(ids, since, AUDIT_NOT_WORK),
      this.repo.userNames([...new Set(lateTasks.map((t) => t.toUserId))]),
      this.repo.requestsOf(ids, office.map((u) => u.employee!.id)),
      // client 14/12: what waits on each of them (approvals by role too), as their own «مهامي النهارده» has it
      Promise.all(ids.map((id) => this.teamToday.of(id))),
    ]);
    const waitingOf = new Map(ids.map((id, i) => [id, waiting[i]!]));
    const requestsOf = teamRequests(requests);
    const team = office.map((u) => ({
      userId: u.id, employeeId: u.employee!.id, name: u.employee!.name,
      kpi: kpiBoard?.cards.find((c) => c.employeeId === u.employee!.id)?.score ?? null,
      tasks: [
        ...tasks.filter((t) => t.toUserId === u.id).map((t) => ({ id: t.id, text: taskText(t), done: t.status === "done", late: isTaskLate({ status: t.status, dueOn: isoDay(t.dueOn) }, now), href: `/tasks?id=${t.id}` })),
        ...tickets.filter((t) => t.assignees.some((a) => a.userId === u.id)).map((t) => ({
          id: t.id, text: `TK-${t.number} · ${t.title}`, done: !OPEN_TICKET_STATUSES.includes(t.status), late: isTicketLate(t, now, cal), href: `/tickets?id=${t.id}`,
        })),
      ],
      requests: requestsOf(u.id, u.employee!.id),
      waiting: waitingOf.get(u.id)!,
      logs: logs.filter((l) => l.userId === u.id).slice(0, 8).map((l) => ({ at: l.at.toISOString(), ...auditLine(l) })),
    })).sort((a, b) => a.name.localeCompare(b.name, "ar"));

    return {
      attendance: { day: today, working: isWorkingDay(today, cal), people: attendance }, team, people, ...field,
      attention: homePartOpen(me, "dashAttention") ? this.attentionLines(lateCount, lateTasks, open, names, now, cal) : [],
    };
  }

  /** Nancy's «محتاج انتباهك» lines: anyone's open tasks past their day, the tickets past their SLA. */
  private async officeAttention(today: string, now: Date, cal: WorkCalendar): Promise<AttentionLine[]> {
    const [[lateCount, lateTasks], open] = await Promise.all([this.repo.lateTasks(today), this.repo.openTickets()]);
    const names = await this.repo.userNames([...new Set(lateTasks.map((t) => t.toUserId))]);
    return this.attentionLines(lateCount, lateTasks, open, names, now, cal);
  }

  private attentionLines(lateCount: number, lateTasks: Awaited<ReturnType<DashboardRepository["lateTasks"]>>[1], open: Awaited<ReturnType<DashboardRepository["openTickets"]>>,
    names: Map<string, string>, now: Date, cal: WorkCalendar): AttentionLine[] {
    const who = (id: string) => names.get(id) ?? "—";
    const late = open.filter((t) => isTicketLate(t, now, cal));
    return [
      { key: "tasks", count: lateCount, href: null, items: lateTasks.map((t) => ({ text: taskText(t), sub: `${who(t.toUserId)} · ${isoDay(t.dueOn)}`, href: `/tasks?id=${t.id}` })) },
      { key: "tickets", count: late.length, href: null, items: late.slice(0, 100).map((t) => ({ text: `TK-${t.number} · ${t.title}`, sub: `${t.department} · ${isoDay(t.createdAt)}`, href: `/tickets?id=${t.id}` })) },
    ];
  }

  /**
   * client 2/12 · the period's Showings / Meetings / Farming as lists (time · salesperson · company or place; a Showing
   * opens its lead). `team` (the TL's page): only the ones his people did.
   */
  private async fieldLists(cur: Window, team?: { userIds: string[]; employeeIds: string[] }): Promise<{ visits: FieldList; meetings: FieldList; farming: FieldList }> {
    const [visits, meetings, farming] = await Promise.all([
      this.repo.visitList("visit", cur.from, cur.to, team?.userIds), this.repo.visitList("meeting", cur.from, cur.to, team?.userIds),
      this.repo.farmingList(cur.from, cur.to, team?.employeeIds),
    ]);
    const names = await this.repo.userNames([...new Set([...visits[1], ...meetings[1]].map((v) => v.byUserId))]);
    const list = ([count, items]: typeof visits): FieldList => ({
      // a visit whose lead was deleted mid-read (Prisma loads the lead in a second query) comes back without it: skip it
      count, items: items.filter((v) => v.lead != null).map((v) => ({ id: v.id, at: v.at.toISOString(), who: names.get(v.byUserId) ?? "—", what: v.lead.company?.name ?? v.lead.name, href: `/leads?open=${v.lead.id}`, status: v.outcome === "done" ? "done" as const : "pending" as const })),
    });
    return {
      visits: list(visits), meetings: list(meetings),
      farming: { count: farming[0], items: farming[1].map((f) => ({ id: f.id, at: f.at.toISOString(), who: f.employee?.name ?? "—", what: f.place, href: null })) },
    };
  }

  /**
   * The owners' one page (Ahmed Islam's; client 29/11: Safwat's too): the period against the previous one up to the same
   * point, the funnels, the target line, the teams and the sales ranking, «محتاج انتباهك», and the collections / money /
   * inventory / marketing / advances cards. A card the person may not see comes back null, an attention line he may not
   * see is left out.
   */
  async ahmed(me: CurrentUser, q: AhmedQuery, now = new Date()): Promise<AhmedDashboard> {
    wholeCompany(me);
    return this.page(me, q, now, null);
  }

  /**
   * client 2/12 «داشبورد التيم ليدر»: the owners' page with his own team only (him and his people; another team's lead,
   * deal, unit or person never in it), the quarter's target without the year, his «محتاج انتباهك», today's attendance of
   * his team and the requests waiting for him. For whoever was given it (domain dashboardLayout: a TL by default).
   */
  async tl(me: CurrentUser, q: AhmedQuery, now = new Date()): Promise<TlDashboard> {
    const stored = await this.repo.layoutOf(me.id);
    if (dashboardLayout(stored, { reportsView: me.grants.can("reports", "view"), scope: me.grants.scope, roles: me.roles }) !== "tl") throw new ForbiddenException("داشبورد التيم ليدر مش ليك");
    const cal = await this.time.calendar(), today = localDate(now, cal), team = new Set(me.teamIds), { current: cur } = comparisonWindows(q.period, now, cal, pickOf(q));
    // his people's accounts: the Showings / Meetings are by user, the Farming by employee
    const userIds = (await this.repo.usersOf(me.teamIds)).map((u) => u.id);
    // client 16/12 (Nancy): his attendance and field lists are the «dashOffice» card's, the requests «dashApprovals»'s
    const office = homePartOpen(me, "dashOffice"), asks = homePartOpen(me, "dashApprovals");
    const [page, people, leaves, excused, field] = await Promise.all([
      this.page(asTeam(me), q, now, me.teamIds), office ? this.teamAttendance(team, today, cal) : [],
      asks ? this.leaves.waitingFor(me) : [], asks ? this.excuses.waitingFor(me) : [], office ? this.fieldLists(cur, { userIds, employeeIds: me.teamIds }) : { visits: NO_FIELD, meetings: NO_FIELD, farming: NO_FIELD },
    ]);
    return {
      ...page, ...field,
      attendance: { day: today, working: isWorkingDay(today, cal), people },
      approvals: [
        ...leaves.map((l) => ({ kind: "leave" as const, id: l.id, name: l.name, type: l.type, from: l.from, to: l.to, days: l.days, reason: l.reason })),
        ...excused.map((x) => ({ kind: "excuse" as const, id: x.id, name: x.name, type: `Excuse #${x.number}`, from: x.day, to: x.day, days: null, reason: x.reason })),
      ].sort((a, b) => a.from.localeCompare(b.from)),
    };
  }

  /** Today's attendance of the TL's team (his page's attendance card). */
  private async teamAttendance(team: ReadonlySet<string>, today: string, cal: WorkCalendar) {
    const [staff, [rows, excuses], onLeave] = await Promise.all([this.repo.staff(), this.repo.attendanceOn(today), this.leaves.employeesOnLeave(today)]);
    return attendanceOf(staff.filter((u) => team.has(u.employee!.id)), rows, excuses, onLeave, isWorkingDay(today, cal));
  }

  /**
   * The owners' page for the period; `team` (client 2/12, the TL's page, `me` already in the team's scope): only these
   * employees' deals, units and people, his own attention lines, and no year, money, purchases or marketing cards.
   */
  private async page(me: CurrentUser, q: AhmedQuery, now: Date, team: string[] | null): Promise<AhmedDashboard> {
    const tl = !!team, only = team ?? undefined;
    const cal = await this.time.calendar(), today = localDate(now, cal);
    const { current: cur, previous: prev } = comparisonWindows(q.period, now, cal, pickOf(q));
    const from = localDate(cur.from, cal), to = lastDay(cur, cal);
    // the teams: the quarter the period ends in (today's for today / this week)
    const quarter = quarterOfDay(to), qb = quarterBounds(quarter, cal);
    // the target card: the year to make and one quarter of it (management, 22 Nov), the period's unless picked on the card
    const tq = q.tq ?? quarter, tqb = quarterBounds(tq, cal), tqd = quarterDays(tq), year = tq.slice(0, 4);
    const yearMonths = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
    const yb = { from: monthBounds(yearMonths[0]!, cal).from, to: monthBounds(yearMonths[11]!, cal).to };
    // client 29/11: the sales ranking is always this quarter's, whatever the period
    const nowQ = quarterOfDay(today), nqb = quarterBounds(nowQ, cal);
    // the TL's page shows its team's cards whatever his module grants (the dashboard was given to him), never money's
    const leads = leadScope(me) as never, can = (m: Parameters<typeof me.grants.can>[0]) => (tl ? TL_SEES.includes(m) : me.grants.can(m, "view"));
    // client 16/12 (Nancy): every card is a part of «home» (home-parts.ts); a closed card's data is left out
    const card = (key: string) => homePartOpen(me, key);
    const pair = async <T>(f: (w: Window) => Promise<T>) => { const [a, b] = await Promise.all([f(cur), f(prev)]); return { now: a, before: b }; };
    const seesMoney = !tl && can("finance") && !me.fields.hidden("finance").has("amount") && card("dashMoney");
    const split = (p: { now: { type: string; count: number }[]; before: { type: string; count: number }[] }) => {
      const s = rentSale(p.now);
      return { now: s.total, before: rentSale(p.before).total, rent: s.rent, sale: s.sale };
    };
    const [visits, deals, newLeads, unitRows, collected, [byStage, byType], nearClose, quarterFig, yearFig, tqFig, nowFig, byPerson, dealsBy, settings, closed, totals] = await Promise.all([
      pair((w) => this.repo.visits({ leads }, w.from, w.to)), pair((w) => this.repo.dealsClosed(w.from, w.to, only)),
      pair((w) => this.repo.leadsSince(leads, w.from, w.to).then(([n]) => n)), pair((w) => this.repo.unitsAdded(w.from, w.to, only)),
      seesMoney ? pair((w) => this.repo.collected(w.from, w.to)) : null,
      this.repo.funnels(leads, cur.from, cur.to), this.repo.stageCounts(leads, [toDb("Near to Close")]),
      // client 2/12: the TL's target card is his team's quarter only
      this.targets.rangeFigures(me, qb.from, qb.to, quarterMonths(quarter)), tl ? null : this.targets.rangeFigures(me, yb.from, yb.to, yearMonths),
      tq === quarter ? null : this.targets.rangeFigures(me, tqb.from, tqb.to, quarterMonths(tq)),
      nowQ === quarter ? null : this.targets.rangeFigures(me, nqb.from, nqb.to, quarterMonths(nowQ)),
      this.repo.visitsByPerson(cur.from, cur.to), this.repo.dealsByPerson(cur.from, cur.to), this.settings.all(),
      can("inventory") && card("dashInventory") ? this.repo.unitsClosed(cur.from, cur.to, only) : null,
      // client 2/12: the company's totals now, whatever the period, and the period's expenses against the previous one's
      tl ? null : Promise.all([
        this.repo.leadsByType(leads), this.repo.dealsClosed(),
        seesMoney ? pair((w) => this.vouchers.paidBetween(localDate(w.from, cal), lastDay(w, cal))) : null,
        // client 2/12: «Approach» · «Farming» by the period, and the Seats' m² now (only for who may open the Seats grid)
        pair((w) => this.repo.fieldWork(w.from, w.to)),
        can("sheets_accounts") && card("dashSeats") ? this.sheets.seats() : null,
      ]),
    ]);
    const doneDeals = split(deals), units = split(unitRows);
    const [money, finance, collections, marketing, attention, [unitsBy, farmingBy, ticketsBy, callsBy, lateRows, leadsBy], kpiBoard, purchases, penalties, paid] = await Promise.all([
      !tl && can("contracts") && card("dashMoney") ? this.money(me, from, to, today, now) : null,
      seesMoney ? this.finance() : null,
      can("contracts") && card("dashCollections") ? this.contracts.expected(me, from, to, now).then((rows) => overdueFirst(rows).slice(0, 100)) : null,
      can("marketing") && card("dashMarketing") ? this.marketing(leads, cur, from, to, today) : null,
      card("dashAttention") ? this.attention(me, leads, settings.dashboardStaleNearClose, { cur, from, to, today, now }, team) : [],
      this.repo.teamActivity(quarterFig.map((f) => f.employeeId), quarterFig.map((f) => f.userId), { from: cur.from, to: cur.to, fromDay: from, toDay: to }),
      // client 2/12 «% KPIs»: the KPI cards of the teams' quarter (a quarter with no cards yet, or no KPI access: none); the TL's: his people's
      !card("dashKpis") ? null : team ? this.kpis.teamScores(team, quarter) : can("kpis") ? this.kpis.board(me, "all", quarter).catch(() => null) : null,
      // client 2/12 «المشتريات» and «الجزاءات», by the period
      can("procurement") && card("dashPurchases") ? this.purchases.bought(me, cur.from, cur.to) : null,
      can("hr") && card("dashPenalties") ? this.care.between(me, from, to, true) : null,
      // client 2/12 «دخل السيلز»: the commissions and salaries paid in the period
      seesMoney ? Promise.all([this.repo.commissionsPaid(from, to), this.repo.payrollPaid(from, to)]) : null,
    ]);

    const hide = me.fields.hidden("reports");
    const paced = (rows: Figure[], from: string, to: string): PacedBar => {
      const t = teamProgress(rows), pace = targetPace({ goal: t.goal, achieved: t.achieved, from, to, today }, cal), off = hide.has("value") || t.goal <= 0;
      return { ...barOf(t, hide), expected: off ? "" : toDecimal(pace.expected), perDay: off || hide.has("achieved") || pace.perDay == null ? null : toDecimal(pace.perDay) };
    };
    const seen = (userId: string, kind: string) => byPerson.filter((x) => x.byUserId === userId && x.kind === kind).reduce((n, x) => n + x._count._all, 0);
    const member = (f: Figure): AhmedPerson => ({
      employeeId: f.employeeId, userId: f.userId, name: f.name, achieved: hide.has("achieved") ? "" : toDecimal(f.achieved),
      percent: hide.has("percent") ? null : targetProgress(f.achieved, f.goal) ?? 0, // no target = 0% on this table, not «—»
      kpi: kpiBoard?.cards.find((c) => c.employeeId === f.employeeId)?.score ?? null,
      visits: seen(f.userId, "visit"), meetings: seen(f.userId, "meeting"), deals: dealsBy.find((x) => x.employeeId === f.employeeId)?._count._all ?? 0,
      // client 2/12: the units he brought, his Farming & Approach done, his tickets still open, his calls, his late days without an Excuse
      inventory: unitsBy.find((x) => x.agentId === f.employeeId)?._count._all ?? 0,
      farming: farmingBy.find((x) => x.employeeId === f.employeeId)?._count._all ?? 0,
      leads: leadsBy.find((x) => x.assignedToId === f.employeeId)?._count._all ?? 0,
      requests: ticketsBy.find((x) => x.fromUserId === f.userId)?._count._all ?? 0,
      calls: callsBy.find((x) => x.byUserId === f.userId)?._count._all ?? 0,
      late: can("hr") ? lateRows.filter((x) => x.employeeId === f.employeeId && lateWithoutExcuse(x)).length : null,
    });
    const sum = (xs: AhmedPerson[], k: Exclude<TeamCount, "late">) => xs.reduce((n, x) => n + x[k], 0);
    // the teams' percent is of the money target (the deals' commission against the months' targets), not the KPIs
    // client 2/12: the TL's page is one team — his, himself in it
    const tlOf = (f: Figure) => (tl ? me.employeeId : f.tlId);
    const teams = !card("dashTeams") ? [] : [...new Set(quarterFig.flatMap((f) => { const id = tlOf(f); return id ? [id] : []; }))].map((tlId) => {
      const rows = quarterFig.filter((f) => tlOf(f) === tlId), members = rows.map(member).sort(byPercent), led = rows.find((f) => f.tlId === tlId);
      return {
        tlId, tl: tl ? me.name : rows[0]!.tl ?? "", team: (led ?? rows[0]!).team, percent: hide.has("percent") ? null : teamProgress(rows).percent ?? 0, kpi: teamKpi(members.map((m) => m.kpi)),
        visits: sum(members, "visits"), meetings: sum(members, "meetings"), deals: sum(members, "deals"), inventory: sum(members, "inventory"),
        farming: sum(members, "farming"), leads: sum(members, "leads"), requests: sum(members, "requests"), calls: sum(members, "calls"),
        late: can("hr") ? members.reduce((n, x) => n + (x.late ?? 0), 0) : null, members,
      };
    }).sort(byPercent);
    const funnel = (side: "rent" | "sale"): Funnel => {
      const counts = FUNNEL_STAGES.map((stage) => byStage.filter((x) => funnelOf(x.type) === side && x.stage === toDb(stage)).reduce((n, x) => n + x._count._all, 0));
      return {
        total: byType.filter((x) => funnelOf(x.type) === side).reduce((n, x) => n + x._count._all, 0),
        steps: funnelSteps(counts),
      };
    };
    const ranked = rankByAchieved((nowFig ?? quarterFig).map((f) => ({ f, achieved: f.achieved, percent: targetProgress(f.achieved, f.goal) })));
    const income = finance && paid && salesIncomeRows(ranked.map(({ f }) => f), finance.hold, ...paid);
    const closedOf = (rent: boolean) => (closed ?? []).filter((x) => (x.type === "Rent") === rent).reduce((n, x) => n + x._count._all, 0);
    return {
      period: q.period, from, to, quarter, targetQuarter: tq, year,
      strip: {
        visits: { now: count(visits.now, "visit"), before: count(visits.before, "visit") }, meetings: { now: count(visits.now, "meeting"), before: count(visits.before, "meeting") },
        doneDeals, leads: newLeads, units, collected, expenses: totals?.[2] ?? null, nearClose: nearClose.reduce((n, x) => n + x._count._all, 0),
        approach: totals && card("dashLeads") ? { now: totals[3].now.approach, before: totals[3].before.approach, requests: totals[3].now.requests } : null,
        farming: totals && card("dashLeads") ? { now: totals[3].now.farming, before: totals[3].before.farming, units: totals[3].now.units } : null,
        company: totals && { leads: rentSale(totals[0]), deals: rentSale(totals[1]), seats: totals[4] },
        today: finance && { received: finance.today.received, paid: finance.today.paid },
      },
      funnels: { rent: funnel("rent"), sale: funnel("sale") },
      targets: { year: yearFig && paced(yearFig, `${year}-01-01`, `${year}-12-31`), quarter: paced(tqFig ?? quarterFig, tqd.from, tqd.to) },
      teams,
      ranking: {
        quarter: nowQ,
        rows: !card("dashTeams") ? [] : ranked.map(({ f, percent }) => ({
          employeeId: f.employeeId, userId: f.userId, name: f.name, achieved: hide.has("achieved") ? "" : toDecimal(f.achieved),
          goal: hide.has("value") ? "" : toDecimal(f.goal), percent: hide.has("percent") ? null : percent,
        })),
      },
      income,
      collections,
      attention: [...attention, ...(finance && card("dashAttention") ? [{ key: "budget" as const, count: finance.broken, href: "/finance?tab=budget", items: null }] : [])],
      staleDays: settings.dashboardStaleNearClose,
      money: money && { ...money, receivables: finance?.receivables ?? null },
      balances: finance?.balances ?? null,
      advances: finance?.advances ?? null,
      purchases,
      penalties: penalties && {
        total: me.fields.hidden("hr").has("deductionAmount") ? "" : toDecimal(penalties.reduce((s, p) => s + fromDecimal(p.deductionAmount), 0)), items: penalties.slice(0, 100),
      },
      inventory: closed && { added: units.now, rented: closedOf(true), sold: closedOf(false), byArea: unitsByArea(unitRows.now) },
      marketing,
    };
  }

  /** «الفلوس»: the period's installments collected vs due (client 29/11: by the filter), and those due in the next 7 days. */
  private async money(me: CurrentUser, from: string, to: string, today: string, now: Date) {
    const [report, soon] = await Promise.all([this.contracts.collections(me, from.slice(0, 7), now, { from, to }), this.contracts.expected(me, today, dueSoonEnd(today), now)]);
    // client 29/11: dollars are never added to pounds
    const total = (usd: boolean) => toDecimal(soon.filter((i) => (i.currency === "USD") === usd).reduce((s, i) => s + fromDecimal(i.amount), 0));
    const usd = (report.dueUsd && fromDecimal(report.dueUsd) > 0) || soon.some((i) => i.currency === "USD") ? { due: report.dueUsd, nextWeek: total(true) } : null;
    return { collected: report.collected, due: report.due, nextWeek: { count: soon.length, amount: total(false) }, usd };
  }

  /** «Marketing» (client 29/11, by the period): the leads by channel, the ads marketing typed, the campaigns running or not. */
  private async marketing(leads: never, cur: Window, from: string, to: string, today: string): Promise<AhmedDashboard["marketing"]> {
    const [channels, ads, campaigns] = await Promise.all([this.repo.leadsByChannel(leads, cur.from, cur.to), this.ads.byChannel(from, to), this.repo.campaigns()]);
    const live = campaigns.filter((c) => isCampaignLive({ startsOn: isoDay(c.startsOn), endsOn: c.endsOn ? isoDay(c.endsOn) : null }, today));
    const card = (c: { id: string; name: string }) => ({ id: c.id, name: c.name });
    return {
      channels: channels.map((c) => ({ channel: c.channel, leads: c._count._all })).sort((a, b) => b.leads - a.leads), ads,
      live: live.map(card), off: campaigns.filter((c) => !live.includes(c)).slice(0, 6).map(card),
    };
  }

  /**
   * «محتاج انتباهك» (client 29/11) except the budget line (it comes with the finance figures): each with its page or its
   * list. `team` (client 2/12, the TL's page): the warnings a Team Leader acts on BEFORE one of his people takes a
   * Threshold or a block — who is under the Threshold mid-quarter, his leads 24 hours without an action, his leads the SLA
   * pulled, the blocks his people got, the units they brought missing data — his team only.
   */
  private async attention(me: CurrentUser, leads: never, staleDays: number, p: { cur: Window; from: string; to: string; today: string; now: Date }, team: string[] | null = null): Promise<AttentionLine[]> {
    const tl = !!team, can = (m: Parameters<typeof me.grants.can>[0]) => (tl ? TL_SEES.includes(m) : me.grants.can(m, "view")), ago = (days: number) => new Date(p.now.getTime() - days * DAY);
    const [sla, stale, idle, installments, threshold, big, late, moves, units, missing, scores, rests] = await Promise.all([
      can("leads") ? Promise.all([this.repo.slaRunning(leads), this.leads.slaClock(p.now)]).then(([rows, clock]) => rows.filter((x) => clock(x as never)?.level === "pull").length) : null,
      !tl && can("leads") ? this.repo.staleNearClose(leads, ago(staleDays)) : null,
      can("leads") ? this.repo.idleLeads(leads, tl ? tlIdleSince(p.now) : ago(IDLE_LEAD_DAYS), IDLE_SKIPPED_STAGES.map(toDb)) : null,
      !tl && can("contracts") && !me.fields.hidden("contracts").has("late") ? this.contracts.expected(me, EVER, dueSoonEnd(p.today), p.now).then(overdueFirst) : null,
      !tl && can("kpis") ? this.kpis.underThreshold(quartersBetween(p.from, p.to)) : null,
      !tl && can("deals") ? this.repo.bigDeals(p.cur.from, p.cur.to) : null,
      !tl && can("hr") ? this.repo.lateBetween(p.from, p.to).then((rows) => rows.filter(lateWithoutExcuse)) : null,
      can("leads") ? this.repo.moves(p.cur.from, p.cur.to) : null,
      !tl && can("inventory") ? this.inventory.summary(me) : null,
      team && this.inventory.missingBy(me, team),
      team && this.kpis.teamScores(team),
      !tl && me.grants.can("finance", "view") && !me.fields.hidden("deals").has("remaining") ? this.repo.dealRests(new Date(`${p.today}T00:00:00Z`)) : null,
    ]);
    // the TL's: only what moved from or to one of his people
    const mine = (id: string | null) => !team || onTeam(team, id);
    const owner = (b: unknown) => (b && typeof b === "object" && !Array.isArray(b) && typeof (b as { assignedToId?: unknown }).assignedToId === "string" ? (b as { assignedToId: string }).assignedToId : null);
    const pulled = (moves ?? []).flatMap((m) => { const a = owner(m.before), b = owner(m.after); return a && b && a !== b && (mine(a) || mine(b)) ? [{ ...m, from: a, to: b }] : []; });
    // client 29/11 «Block leads»: the hand reassigns of one bulk-bar action (the batch id on their audit rows), 2+ to one salesperson
    const batchOf = (a: unknown) => (a && typeof a === "object" && !Array.isArray(a) && typeof (a as { batch?: unknown }).batch === "string" ? (a as { batch: string }).batch : null);
    const blocks = moves && leadBlocks(moves.flatMap((m) => {
      const batch = batchOf(m.after), to = owner(m.after);
      return m.action === "reassign" && batch && to && mine(to) && m.userId ? [{ batch, toId: to, byUserId: m.userId, at: m.at }] : [];
    }));
    // client 2/12: a warning before the Threshold, from the middle of the open quarter (domain thresholdWarning)
    const warned = scores?.quarter ? scores.cards.filter((c) => thresholdWarning({ score: c.score, quarter: scores.quarter!, today: p.today, open: scores.open }, scores.bands)) : null;
    const leadRows = [...(stale?.[1] ?? []), ...(idle?.[1] ?? [])];
    const [names, pulledLeads, handers] = await Promise.all([
      this.repo.names([...new Set([...leadRows.flatMap((l) => (l.assignedToId ? [l.assignedToId] : [])), ...pulled.flatMap((m) => [m.from, m.to]), ...(blocks ?? []).map((b) => b.toId)])]),
      this.repo.leadsByIds([...new Set(pulled.map((m) => m.entityId))]),
      this.repo.userNames([...new Set((blocks ?? []).map((b) => b.byUserId))]),
    ]);
    const who = (id: string | null) => (id && names.get(id)) || "—";
    const lead = (l: (typeof leadRows)[number]): AttentionItem => ({ text: l.company?.name ? `${l.name} · ${l.company.name}` : l.name, sub: `${l.code} · ${who(l.assignedToId)}`, href: `/leads?open=${l.id}` });
    const list = (key: AttentionLine["key"], items: AttentionItem[], total = items.length): AttentionLine => ({ key, count: total, href: null, items: items.slice(0, 100) });
    const lines: (AttentionLine | null)[] = [
      warned && list("thresholdWarn", warned.map((x) => ({ text: x.name, sub: `${scores!.quarter} · ${x.score}%`, href: "/kpis" }))),
      sla == null ? null : { key: "sla", count: sla, href: "/leads?stage=Fresh", items: null },
      stale && list("nearClose", stale[1].map(lead), stale[0]),
      idle && list(tl ? "idleDay" : "idle", idle[1].map(lead), idle[0]),
      installments && list("installments", installments.map((i) => ({ text: i.client, sub: `${i.code} · ${i.dueOn} · ${i.amount} ${i.currency}`, href: `/contracts?open=${i.contractId}` }))),
      rests && list("dealRest", rests.map((r) => ({ text: r.deal.company, sub: `${r.deal.code} · ${isoDay(r.restDueOn!)} · ${r.rest!.toFixed(2)}`, href: `/deals?open=${r.deal.id}` }))),
      threshold && list("threshold", threshold.map((x) => ({ text: x.name, sub: `${x.quarter} · ${Math.round(x.score)}%`, href: "/kpis" }))),
      big && list("bigDeals", big.map((d) => ({ text: d.company, sub: `${d.code} · ${d.space} m²`, href: `/deals?open=${d.id}` }))),
      late && list("late", late.map((x) => ({ text: x.employee.name, sub: isoDay(x.day), href: "/hr?tab=att", minutes: x.lateMinutes }))),
      moves && list("pulled", pulled.map((m) => {
        const l = pulledLeads.find((x) => x.id === m.entityId);
        return { text: l ? `${l.code} · ${l.name}` : m.entityId, sub: localDate(m.at), href: `/leads?open=${m.entityId}`, move: { from: who(m.from), to: who(m.to) } };
      })),
      // the count is the salespeople, the list one row per block; a row opens his leads that reached him that day
      blocks && list("blocks", blocks.map((b) => {
        const day = localDate(b.at);
        return { text: who(b.toId), sub: day, href: `/leads?assignedToId=${b.toId}&assignedFrom=${day}&assignedTo=${day}`, block: { leads: b.leads, by: handers.get(b.byUserId) ?? "—" } };
      }), new Set(blocks.map((b) => b.toId)).size),
      units ? { key: "units", count: units.missing, href: "/inventory?missing=1", items: null } : null,
      missing && list("units", missing.map((u) => ({ text: u.code, sub: u.missing.join(" · "), href: `/inventory?open=${u.id}` }))),
    ];
    return lines.filter((x): x is AttentionLine => !!x);
  }

  /** The smaller dashboard of a role (14.1): my leads today and by stage, my Visits and Meetings, my month and quarter. */
  async mine(me: CurrentUser, now = new Date()): Promise<MyDashboard> {
    const cal = await this.time.calendar(), r = ranges(now, cal), leads = leadScope(me) as never;
    // client 16/12 (Nancy): these are the «أرقام الليدز والمراحل والتارجت» card's; closed, they're left out
    if (!homePartOpen(me, "dashLeads")) return { day: r.p.today, today: { leads: 0, visits: 0, meetings: 0 }, stages: [], targets: null };
    const [[newLeads], stages, visits, month, quarter] = await Promise.all([
      this.repo.leadsSince(leads, r.today.from), this.stages(leads), this.repo.visits({ userId: me.id }, r.today.from, now),
      me.employeeId ? this.targets.rangeFigures(me, r.month.from, r.month.to, [r.p.month], me.employeeId) : [],
      me.employeeId ? this.targets.rangeFigures(me, r.quarter.from, r.quarter.to, r.p.quarterMonths, me.employeeId) : [],
    ]);
    const hide = me.fields.hidden("reports");
    return {
      day: r.p.today, today: { leads: newLeads, visits: count(visits, "visit"), meetings: count(visits, "meeting") }, stages,
      targets: month[0] && quarter[0] ? { month: barOf(teamProgress(month), hide), quarter: barOf(teamProgress(quarter), hide) } : null,
    };
  }

  /** 14.2 · a click on a person: his Showings, Meetings and target this week, month and quarter (within my scope). */
  async person(me: CurrentUser, employeeId: string, now = new Date()): Promise<PersonPerformance> {
    const cal = await this.time.calendar(), r = ranges(now, cal), hide = me.fields.hidden("reports");
    const periods = [
      { key: "week" as const, ...r.week, months: [] as string[] }, { key: "month" as const, ...r.month, months: [r.p.month] },
      { key: "quarter" as const, ...r.quarter, months: [...r.p.quarterMonths] },
    ];
    const figures = await Promise.all(periods.map((p) => this.targets.rangeFigures(me, p.from, p.to, p.months, employeeId)));
    const who = figures[0]![0];
    if (!who) throw new NotFoundException("السيلز ده مش موجود أو مش من حقك");
    const visits = await Promise.all(periods.map((p) => this.repo.visits({ userId: who.userId }, p.from, now)));
    return {
      employeeId: who.employeeId, name: who.name, team: who.team,
      periods: periods.map((p, i) => ({
        key: p.key, from: localDate(p.from, cal), to: localDate(new Date(p.to.getTime() - 1), cal), visits: count(visits[i]!, "visit"), meetings: count(visits[i]!, "meeting"),
        target: p.months.length ? barOf(teamProgress(figures[i]!), hide) : { ...barOf(teamProgress(figures[i]!), hide), goal: "" },
      })),
    };
  }

  private async stages(leads: never): Promise<StageCount[]> {
    const rows = await this.repo.stageCounts(leads, DASHBOARD_STAGES.map(toDb));
    return DASHBOARD_STAGES.map((stage) => ({ stage, count: rows.find((x) => x.stage === toDb(stage))?._count._all ?? 0 }));
  }

  /**
   * The finance figures (client 29/11), all as of now: today's money in and out, the balances (the safes and banks
   * without «حساب لله», «حساب لله», the Office Manager's and Procurement's custody), the open advances, what clients owe,
   * the broken budget lines.
   */
  private async finance() {
    const [cash, budget, { accounts, balance }, holders, usd, sales] = await Promise.all([
      this.vouchers.cash(), this.vouchers.budget(), this.ledger.balances(), this.repo.usersWithRoles(DASHBOARD_CUSTODY_ROLES), this.vouchers.usdBox(), this.repo.salesAccounts(),
    ]);
    const of = (code: string) => { const a = accounts.find((x) => x.code === code); return a ? toDecimal(balance.get(a.id) ?? 0) : null; };
    return {
      today: cash.today,
      receivables: of(CLIENTS_PARENT) ?? "0.00",
      balances: {
        // client 2/12: the dollar safe is shown apart (its dollars), never added to the pounds
        company: toDecimal(cash.accounts.filter((a) => a.code !== CHARITY_ACCOUNT && a.code !== USD_SAFE_ACCOUNT).reduce((s, a) => s + fromDecimal(a.balance), 0)),
        usd: usd.balance, // «خزنة الدولار» the accountant keeps (client 29/11)
        charity: of(CHARITY_ACCOUNT),
        custody: holders.map((u) => ({ name: u.employee?.name ?? "", balance: cash.custody.find((h) => h.userId === u.id)?.balance ?? "0.00" })),
      },
      advances: cash.advances.filter((h) => fromDecimal(h.balance) > 0).map((h) => ({ name: h.name, balance: h.balance })),
      /** client 2/12 «هولد»: each employee's 21103 balance now (commission booked, not paid yet) */
      hold: new Map(sales.map((a) => [a.partyId!, balance.get(a.id) ?? 0])),
      broken: budget.rows.filter((b) => b.active && budgetBroken(fromDecimal(b.spent), b.budget ? fromDecimal(b.budget) : null)).length,
    };
  }
}

/**
 * The company dashboard counts the whole company in places (late names, done deals, units, pulled leads): only for one
 * who sees every record, as dashboardLayout gives it. A person a head listed for «التقارير» with his team's scope keeps
 * the reports page in that scope, not this.
 */
function wholeCompany(me: CurrentUser) {
  if (me.grants.scope !== "all") throw new ForbiddenException("الداشبورد ده للي بيشوف الشركة كلها");
}

type Staff = Awaited<ReturnType<DashboardRepository["staff"]>>;
type DayRows = Awaited<ReturnType<DashboardRepository["attendanceOn"]>>;

/**
 * «حضور النهارده» (client 2/12): a mark per person, by name. The owners aren't on the attendance; a part-timer doesn't
 * fingerprint (only shown when he has a row).
 */
function attendanceOf(staff: Staff, rows: DayRows[0], excuses: DayRows[1], onLeave: ReadonlySet<string>, working: boolean) {
  const byEmp = new Map(rows.map((r) => [r.employeeId, r])), excused = new Set(excuses.map((x) => x.employeeId));
  return staff.filter((u) => !u.roles.some((r) => r.role.key === "admin") && (!u.employee!.partTime || byEmp.has(u.employee!.id))).map((u) => {
    const e = u.employee!, r = byEmp.get(e.id);
    return {
      employeeId: e.id, name: e.name, department: e.department, checkIn: r?.checkInAt?.toISOString() ?? null, lateMinutes: r?.lateMinutes ?? 0,
      mark: attendanceMark({ kind: r?.kind ?? null, lateMinutes: r?.lateMinutes ?? 0, onLeave: onLeave.has(e.id), excuse: excused.has(e.id), working }),
    };
  }).sort((a, b) => a.name.localeCompare(b.name, "ar"));
}

/**
 * client 2/12 «داشبورد التيم ليدر»: the person as his own team sees him — data scope «team» (himself and the people he
 * leads, M-09 2.7) whatever his role's scope, so a page given to an owner still shows his team only. His module
 * grants and field rules stay his.
 */
const asTeam = (me: CurrentUser): CurrentUser => ({ ...me, grants: { scope: "team", can: me.grants.can, actions: me.grants.actions } }); // its parts stay his

/** The period picked on the dashboard's header (a month, a quarter, a year or «من / إلى»). */
const pickOf = (q: AhmedQuery): DashPick => ({
  ...(q.month ? { month: q.month } : {}), ...(q.year && q.quarter ? { quarter: periodId(q.year, q.quarter) } : {}),
  ...(q.period === "year" && q.year ? { year: String(q.year) } : {}), ...(q.from ? { from: q.from } : {}), ...(q.to ? { to: q.to } : {}),
});

/** Today, the office week, the month, the quarter and the year as [from, to) instants on the Cairo calendar. */
function ranges(now: Date, cal: WorkCalendar) {
  const p = dashboardPeriods(localDate(now, cal)), from = dayStart(p.today, cal);
  const months = (a: string, b: string) => ({ from: monthBounds(a, cal).from, to: monthBounds(b, cal).to });
  return {
    p, today: { from, to: new Date(from.getTime() + DAY) },
    week: { from: dayStart(p.week.from, cal), to: new Date(dayStart(p.week.to, cal).getTime() + DAY) },
    month: months(p.month, p.month), quarter: months(p.quarterMonths[0], p.quarterMonths[2]),
  };
}

type Paid = Awaited<ReturnType<DashboardRepository["commissionsPaid"]>>;
type Payroll = Awaited<ReturnType<DashboardRepository["payrollPaid"]>>;

/** client 2/12 «دخل السيلز»: the ranking's people, each with what he's owed and what he was paid in the period, and the totals. */
function salesIncomeRows(people: { employeeId: string; userId: string; name: string }[], hold: Map<string, Piasters>, commissions: Paid, payroll: Payroll): AhmedDashboard["income"] {
  // 11.6: the KPI reward (+) each approved month carried, per user (a line approved before 11.6 has none)
  const kpi = new Map<string, Piasters>();
  for (const a of payroll.approvals) for (const l of Array.isArray(a.lines) ? a.lines : []) {
    const line = l as { userId?: unknown; kpi?: unknown };
    if (typeof line.userId === "string" && typeof line.kpi === "string") kpi.set(`${a.month}:${line.userId}`, fromDecimal(line.kpi));
  }
  const money = (x: SalesIncome) => ({ hold: toDecimal(x.hold), total: toDecimal(x.total), commissions: toDecimal(x.commissions), salaries: toDecimal(x.salaries), rewards: toDecimal(x.rewards) });
  const figures = people.map((p) => salesIncome({
    hold: hold.get(p.employeeId) ?? 0,
    commissions: fromDecimal(commissions.find((c) => c.employeeId === p.employeeId)?._sum.amount?.toFixed(2) ?? "0"),
    payroll: payroll.runs.flatMap((r) => r.lines.filter((l) => l.userId === p.userId).map((l) => ({ net: fromDecimal(l.net.toFixed(2)), kpi: kpi.get(`${r.month}:${p.userId}`) ?? 0 }))),
  }));
  return { rows: people.map((p, i) => ({ employeeId: p.employeeId, name: p.name, ...money(figures[i]!) })), total: money(incomeTotals(figures)) };
}

/** The last Cairo day of a [from, to) window (its first when it's empty). */
const lastDay = (w: { from: Date; to: Date }, cal: WorkCalendar) => localDate(new Date(Math.max(w.from.getTime(), w.to.getTime() - 1)), cal);
const count = (rows: { kind: string; _count: { _all: number } }[], kind: string) => rows.filter((x) => x.kind === kind).reduce((n, x) => n + x._count._all, 0);
const byPercent = (a: { percent: number | null }, b: { percent: number | null }) => (b.percent ?? -1) - (a.percent ?? -1);

/** M-09 field permissions of «التقارير والتارجت»: a hidden amount comes blank, a hidden percent null. */
function barOf(t: { goal: Piasters; achieved: Piasters; percent: number | null }, hidden: ReadonlySet<string>): TargetBar {
  return { goal: hidden.has("value") ? "" : toDecimal(t.goal), achieved: hidden.has("achieved") ? "" : toDecimal(t.achieved), percent: hidden.has("percent") ? null : t.percent };
}

type OpenRequests = Awaited<ReturnType<DashboardRepository["requestsOf"]>>;

/**
 * client 10/12 (Nancy) · a person's open requests for their «Team tasks» box: what waits on them by name first, then
 * what they sent, oldest first in each. A leave / Excuse they decide for someone else names that person.
 */
function teamRequests([tickets, leaves, excuses, purchases, papers, sheets, companies, tags]: OpenRequests) {
  return (userId: string, employeeId: string): TeamRequestLine[] => {
    const at = (d: Date) => d.toISOString();
    const lines: TeamRequestLine[] = [
      ...tickets.filter((t) => t.fromUserId === userId).map((t) => ({ id: t.id, kind: "ticket" as const, ref: `TK-${t.number} · ${t.title}`, on: false, at: at(t.createdAt), href: `/tickets?id=${t.id}` })),
      ...leaves.filter((l) => l.employeeId === employeeId || (l.tlUserId === userId && l.status === "PENDING_TL")).map((l) => {
        const on = l.employeeId !== employeeId;
        return { id: l.id, kind: "leave" as const, ref: [on ? l.employee.name : null, l.type, isoDay(l.fromDay)].filter(Boolean).join(" · "), on, at: at(l.createdAt), href: "/hr?tab=leaves" };
      }),
      ...excuses.filter((e) => e.employeeId === employeeId || (e.tlUserId === userId && e.status === "pending_tl")).map((e) => {
        const on = e.employeeId !== employeeId;
        return { id: e.id, kind: "excuse" as const, ref: [on ? e.employee.name : null, isoDay(e.day)].filter(Boolean).join(" · "), on, at: at(e.createdAt), href: "/hr?tab=leaves" };
      }),
      ...purchases.filter((p) => p.createdById === userId).map((p) => ({ id: p.id, kind: "purchase" as const, ref: `PR-${p.no} · ${p.item}`, on: false, at: at(p.createdAt), href: `/procurement?open=${p.id}` })),
      ...papers.filter((d) => d.userId === userId).map((d) => ({ id: d.id, kind: "paper" as const, ref: d.template.name, on: false, at: at(d.createdAt), href: "/papers?tab=mine" })),
      ...sheets.filter((c) => c.createdById === userId).map((c) => ({ id: c.id, kind: "callSheet" as const, ref: c.title, on: false, at: at(c.createdAt), href: "/calls" })),
      ...companies.filter((c) => c.byUserId === userId).map((c) => ({ id: c.id, kind: "company" as const, ref: c.name, on: false, at: at(c.createdAt), href: `/leads?open=${c.leadId}` })),
      ...tags.filter((g) => g.byUserId === userId || g.approverId === employeeId).map((g) => ({ id: g.id, kind: "tag" as const, ref: g.lead.name, on: g.approverId === employeeId, at: at(g.createdAt), href: "/leads?tags=1" })),
    ];
    return lines.sort((a, b) => Number(b.on) - Number(a.on) || a.at.localeCompare(b.at));
  };
}
