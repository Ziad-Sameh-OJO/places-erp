import { Inject, Injectable } from "@nestjs/common";
import type { Prisma, PrismaClient } from "@places/db";
import { BIG_DEAL_SPACE, LEAD_LIST_STAGES, OPEN_TICKET_STATUSES, TL_COMMENT } from "@places/domain";
import { PRISMA } from "../../core/database/database.module";

/** A lead as the list counts it (1.26 · 1.28): not archived, not in a Draft tab, the «الليدز» tab (not the brokers'). */
const listed = (scope: Prisma.LeadWhereInput): Prisma.LeadWhereInput => ({ AND: [scope, { archivedAt: null, draft: null, kind: "CLIENT" }] });
/** client 2/12 «الدان ديل معناه إنه بقى كلاينت»: a lead on the leads page now (domain isOpenLead); the counts of results keep `listed`. */
const openLead = (scope: Prisma.LeadWhereInput): Prisma.LeadWhereInput => listed({ AND: [scope, { stage: { in: LEAD_LIST_STAGES.map((s) => s.toUpperCase().replace(/ /g, "_")) as never } }] });
/** A Visit / Meeting that happened (or is still to be marked): one marked «ما اتعملتش» doesn't count. */
const held: Prisma.LeadVisitWhereInput = { OR: [{ outcome: null }, { outcome: { not: "not_done" } }] };
const live: Prisma.DealWhereInput = { status: { notIn: ["REJECTED", "CANCELLED"] } };
/** client 2/12, the TL's page: a deal one of his team is on (buyer or seller side); no team = every deal. */
const onTeam = (team?: readonly string[]): Prisma.DealWhereInput => (team ? { participants: { some: { employeeId: { in: [...team] } } } } : {});
/** A lead on an «محتاج انتباهك» list (the first 100 of them). */
const LINE = { select: { id: true, code: true, name: true, assignedToId: true, company: { select: { name: true } } }, take: 100 } as const;
const day = (d: string) => new Date(`${d}T00:00:00Z`);
/** A ticket with what its SLA clock needs (domain TicketClock). */
const TICKET = {
  id: true, number: true, title: true, department: true, type: true, priority: true, status: true, createdAt: true, firstReplyAt: true, resolvedAt: true, slaStartAt: true, deptReplyAt: true,
} as const;

/**
 * 14.1–14.3 · data access only, and read only: counts over the tables the other modules own. The caller's data scope
 * is part of every lead query (never filtered afterwards); what needs a module's rules (targets, money, the ideal
 * employee) comes from that module's service instead.
 */
@Injectable()
export class DashboardRepository {
  constructor(@Inject(PRISMA) private readonly db: PrismaClient) {}

  async layoutOf(userId: string): Promise<string | null> {
    return (await this.db.user.findUnique({ where: { id: userId }, select: { dashboard: true } }))?.dashboard ?? null;
  }

  async cardsOf(userId: string): Promise<unknown> {
    return (await this.db.user.findUnique({ where: { id: userId }, select: { dashboardCards: true } }))?.dashboardCards ?? null;
  }

  async setCards(userId: string, cards: Prisma.InputJsonValue, people?: string[]) {
    await this.db.user.update({ where: { id: userId }, data: { dashboardCards: cards, ...(people ? { dashboardPeople: people } : {}) } });
  }

  /** client 2/12 «Team tasks»: the people Nancy picked (user ids; [] = everyone). */
  async peopleOf(userId: string): Promise<string[]> {
    return (await this.db.user.findUnique({ where: { id: userId }, select: { dashboardPeople: true } }))?.dashboardPeople ?? [];
  }

  /** Every working account with its employee and roles (the attendance and the back office on Nancy's page). */
  staff() {
    return this.db.user.findMany({
      where: { status: "ACTIVE", employee: { isNot: null } },
      select: { id: true, employee: { select: { id: true, name: true, department: true, partTime: true } }, roles: { select: { role: { select: { key: true } } } } },
    });
  }

  /** The accounts of these employees (any status: a Showing made before one left still counts). */
  usersOf(employeeIds: readonly string[]) {
    return this.db.user.findMany({ where: { employee: { id: { in: [...employeeIds] } } }, select: { id: true } });
  }

  /** «حضور النهارده»: the day's rows, the Excuses asked for that day (not refused) by employee. */
  attendanceOn(d: string) {
    return Promise.all([
      this.db.attendanceDay.findMany({ where: { day: day(d) }, select: { employeeId: true, kind: true, lateMinutes: true, checkInAt: true } }),
      this.db.excuseRequest.findMany({ where: { day: day(d), status: { notIn: ["rejected", "refused"] } }, select: { employeeId: true } }),
    ]);
  }

  /** «Team tasks»: their tasks of the day (any status), the ones still open from before, and the ones done today. */
  tasksOf(userIds: string[], today: string, since: Date) {
    return this.db.task.findMany({
      where: { toUserId: { in: userIds }, OR: [{ dueOn: day(today) }, { dueOn: { lt: day(today) }, status: { not: "done" } }, { doneAt: { gte: since } }] },
      select: { id: true, kind: true, title: true, status: true, dueOn: true, toUserId: true, unit: { select: { code: true } } }, orderBy: { dueOn: "asc" }, take: 500,
    });
  }

  /** …and the tickets assigned to them: still open, or settled today. */
  ticketsOf(userIds: string[], since: Date) {
    return this.db.ticket.findMany({
      where: { assignees: { some: { userId: { in: userIds } } }, OR: [{ status: { in: [...OPEN_TICKET_STATUSES] } }, { resolvedAt: { gte: since } }] },
      select: { ...TICKET, assignees: { select: { userId: true } } }, orderBy: { createdAt: "asc" }, take: 500,
    });
  }

  /**
   * client 10/12 (Nancy): every request still open that waits on one of them by name (a leave or an Excuse at its
   * Team Leader, a Tag at its approver) or that one of them sent (a ticket, a leave, an Excuse, a purchase, a document,
   * a calls sheet, a company for the sheet, a Tag). Requests that wait on a role, not a person, show under who sent them.
   */
  requestsOf(userIds: string[], employeeIds: string[]) {
    const users = { in: userIds }, employees = { in: employeeIds };
    return Promise.all([
      this.db.ticket.findMany({ where: { fromUserId: users, status: { in: [...OPEN_TICKET_STATUSES] } }, select: { id: true, number: true, title: true, fromUserId: true, createdAt: true }, take: 300 }),
      this.db.leaveRequest.findMany({
        where: { OR: [{ employeeId: employees, status: { in: ["PENDING_TL", "APPROVED_BY_TL"] } }, { tlUserId: users, status: "PENDING_TL" }] },
        select: { id: true, type: true, fromDay: true, status: true, employeeId: true, tlUserId: true, createdAt: true, employee: { select: { name: true } } }, take: 300,
      }),
      this.db.excuseRequest.findMany({
        where: { OR: [{ employeeId: employees, status: { in: ["pending_tl", "approved_tl"] } }, { tlUserId: users, status: "pending_tl" }] },
        select: { id: true, day: true, status: true, employeeId: true, tlUserId: true, createdAt: true }, take: 300,
      }).then(async (rows) => {
        // an Excuse has no relation to its employee: their names in one more query
        const names = new Map((await this.db.employee.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.employeeId))] } }, select: { id: true, name: true } })).map((e) => [e.id, e.name]));
        return rows.map((r) => ({ ...r, employee: { name: names.get(r.employeeId) ?? "—" } }));
      }),
      this.db.purchase.findMany({ where: { createdById: users, status: { in: ["Pending", "Approved"] } }, select: { id: true, no: true, item: true, status: true, createdById: true, createdAt: true }, take: 300 }),
      this.db.wordDocument.findMany({ where: { userId: users, status: { in: ["pending", "preparing"] } }, select: { id: true, status: true, userId: true, createdAt: true, template: { select: { name: true } } }, take: 300 }),
      this.db.callSheet.findMany({ where: { createdById: users, status: "pending" }, select: { id: true, title: true, createdById: true, createdAt: true }, take: 300 }),
      this.db.companyRequest.findMany({ where: { byUserId: users, status: "pending" }, select: { id: true, name: true, byUserId: true, leadId: true, createdAt: true }, take: 300 }),
      this.db.leadTag.findMany({
        where: { status: "PENDING", OR: [{ byUserId: users }, { approverId: employees }] },
        select: { id: true, byUserId: true, approverId: true, leadId: true, createdAt: true, lead: { select: { name: true } } }, take: 300,
      }),
    ]);
  }

  /** «اللوجز»: what they did in the system since `since`, newest first. */
  logsOf(userIds: string[], since: Date, skipped: readonly string[]) {
    return this.db.auditLog.findMany({
      where: { userId: { in: userIds }, at: { gte: since }, action: { notIn: [...skipped] } },
      select: { userId: true, at: true, action: true, entity: true, before: true, after: true }, orderBy: { at: "desc" }, take: 1000,
    });
  }

  /** client 2/12 · the Showings or Meetings of [from, to) (as the strip counts them): when, who, the lead and its company. */
  /** …`byUserIds` (client 2/12, the TL's page): only the ones his people made. */
  visitList(kind: "visit" | "meeting", from: Date, to: Date, byUserIds?: readonly string[]) {
    const where: Prisma.LeadVisitWhereInput = { AND: [held, { kind, at: { gte: from, lt: to } }, byUserIds ? { byUserId: { in: [...byUserIds] } } : {}] };
    return Promise.all([
      this.db.leadVisit.count({ where }),
      this.db.leadVisit.findMany({ where, select: { id: true, at: true, byUserId: true, outcome: true, lead: { select: { id: true, name: true, company: { select: { name: true } } } } }, orderBy: { at: "desc" }, take: 200 }),
    ]);
  }

  /** client 2/12 · the Farming done in [from, to) (as the strip counts it): when, who, where. */
  farmingList(from: Date, to: Date, employeeIds?: readonly string[]) {
    const where: Prisma.SalesActivityWhereInput = { kind: "Farming", status: "done", at: { gte: from, lt: to }, ...(employeeIds ? { employeeId: { in: [...employeeIds] } } : {}) };
    return Promise.all([
      this.db.salesActivity.count({ where }),
      this.db.salesActivity.findMany({ where, select: { id: true, at: true, place: true, employee: { select: { name: true } } }, orderBy: { at: "desc" }, take: 200 }),
    ]);
  }

  /** «محتاج انتباهك» on Nancy's page: anyone's tasks not done whose day has passed (domain isTaskLate), oldest first. */
  lateTasks(today: string) {
    const where: Prisma.TaskWhereInput = { status: { not: "done" }, dueOn: { lt: day(today) } };
    return Promise.all([
      this.db.task.count({ where }),
      this.db.task.findMany({ where, select: { id: true, kind: true, title: true, dueOn: true, toUserId: true, unit: { select: { code: true } } }, orderBy: { dueOn: "asc" }, take: 100 }),
    ]);
  }

  /** Every open ticket (the caller keeps those past their SLA, domain isTicketLate). */
  openTickets() {
    return this.db.ticket.findMany({ where: { status: { in: [...OPEN_TICKET_STATUSES] } }, select: TICKET, orderBy: { createdAt: "asc" } });
  }

  /** Leads that came in since `from`, and how many of them are Qualified (Interested at least once). */
  leadsSince(scope: Prisma.LeadWhereInput, from: Date, to?: Date) {
    const where = listed({ AND: [scope, { createdAt: { gte: from, ...(to ? { lt: to } : {}) } }] });
    return Promise.all([this.db.lead.count({ where }), this.db.lead.count({ where: { AND: [where, { qualified: true }] } })]);
  }

  /** The leads that came in [from, to) by channel. */
  leadsByChannel(scope: Prisma.LeadWhereInput, from: Date, to: Date) {
    return this.db.lead.groupBy({ by: ["channel"], where: listed({ AND: [scope, { createdAt: { gte: from, lt: to } }] }), _count: { _all: true } });
  }

  stageCounts(scope: Prisma.LeadWhereInput, stages: readonly string[]) {
    return this.db.lead.groupBy({ by: ["stage"], where: { AND: [listed(scope), { stage: { in: stages as never } }] }, _count: { _all: true } });
  }

  /**
   * client 29/11 · the funnels: the leads that came in [from, to) by type and stage now, and by type in all (any tab or
   * Draft, the archive left out: management, 22 Nov).
   */
  funnels(scope: Prisma.LeadWhereInput, from: Date, to: Date) {
    const came: Prisma.LeadWhereInput = { createdAt: { gte: from, lt: to } };
    return Promise.all([
      this.db.lead.groupBy({ by: ["type", "stage"], where: listed({ AND: [scope, came] }), _count: { _all: true } }),
      this.db.lead.groupBy({ by: ["type"], where: { AND: [scope, came, { archivedAt: null }] }, _count: { _all: true } }),
    ]);
  }

  /** Visits and Meetings in [from, to): on the leads in scope, or by one person. */
  visits(by: { leads: Prisma.LeadWhereInput } | { userId: string }, from: Date, to: Date) {
    const who: Prisma.LeadVisitWhereInput = "userId" in by ? { byUserId: by.userId } : { lead: by.leads };
    return this.db.leadVisit.groupBy({ by: ["kind"], where: { AND: [who, held, { at: { gte: from, lt: to } }] }, _count: { _all: true } });
  }

  /** Done Deals registered in [from, to): a rejected or cancelled one doesn't count. */
  /** Done Deals closed in [from, to) by type; no window = every one the company has (client 2/12). */
  async dealsClosed(from?: Date, to?: Date, team?: readonly string[]) {
    const rows = await this.db.deal.groupBy({ by: ["type"], where: { AND: [live, from && to ? { closedAt: { gte: from, lt: to } } : {}, onTeam(team)] }, _count: { _all: true } });
    return rows.map((r) => ({ type: r.type as string, count: r._count._all }));
  }

  /** Units added in [from, to) by their own type (a unit on two sheets counts once, on its type) and area. */
  /**
   * client 2/12 «Approach» · «Farming» on the strip, [from, to): the activities marked done (11.13, by their time, as on
   * the teams' table); the requests = leads opened then by the sales themselves (selfEntered) or by Telesales — an
   * Approach has no link to the lead it brings, so these are the leads the field work opened; the units got = units added
   * then with the salesperson who brought them (Unit.agentId).
   */
  async fieldWork(from: Date, to: Date) {
    const at = { gte: from, lt: to };
    const telesales = (await this.db.user.findMany({ where: { roles: { some: { role: { key: "telesales" } } } }, select: { id: true } })).map((u) => u.id);
    const [acts, requests, units] = await Promise.all([
      this.db.salesActivity.groupBy({ by: ["kind"], where: { status: "done", at }, _count: { _all: true } }),
      this.db.lead.count({ where: { createdAt: at, archivedAt: null, OR: [{ selfEntered: true }, { createdById: { in: telesales } }] } }),
      this.db.unit.count({ where: { createdAt: at, archivedAt: null, agentId: { not: null } } }),
    ]);
    const n = (kind: string) => acts.find((a) => a.kind === kind)?._count._all ?? 0;
    return { approach: n("Approach"), farming: n("Farming"), requests, units };
  }

  /** …`team`: only the units these salespeople brought (Unit.agentId; client 2/12, the TL's page). */
  async unitsAdded(from: Date, to: Date, team?: readonly string[]) {
    const rows = await this.db.unit.groupBy({ by: ["type", "area"], where: { createdAt: { gte: from, lt: to }, archivedAt: null, ...(team ? { agentId: { in: [...team] } } : {}) }, _count: { _all: true } });
    return rows.map((r) => ({ type: r.type as string, area: r.area, count: r._count._all }));
  }

  /** client 2/12 «إجمالي الليدز في الشركة»: every lead on the leads list now (in scope), by type; `openLead` leaves out the Draft Admin (and the Taken back). */
  async leadsByType(scope: Prisma.LeadWhereInput) {
    const rows = await this.db.lead.groupBy({ by: ["type"], where: openLead(scope), _count: { _all: true } });
    return rows.map((r) => ({ type: r.type, count: r._count._all }));
  }

  /** client 29/11 · the sides rented / sold in [from, to): the closes Manar / Randa confirmed (M-03 2.10), by the deal's type. */
  unitsClosed(from: Date, to: Date, team?: readonly string[]) {
    return this.db.unitLock.groupBy({ by: ["type"], where: { status: "locked", lockedAt: { gte: from, lt: to }, deal: onTeam(team) }, _count: { _all: true } });
  }

  /** Visits and Meetings in [from, to) by who made them (the teams' table). */
  visitsByPerson(from: Date, to: Date) {
    return this.db.leadVisit.groupBy({ by: ["byUserId", "kind"], where: { AND: [held, { at: { gte: from, lt: to } }] }, _count: { _all: true } });
  }

  /** The Done Deals each salesperson is on (buyer or seller side), closed in [from, to), not rejected or cancelled. */
  dealsByPerson(from: Date, to: Date) {
    return this.db.dealParticipant.groupBy({ by: ["employeeId"], where: { deal: { AND: [live, { closedAt: { gte: from, lt: to } }] } }, _count: { _all: true } });
  }

  /** The commission that came in [from, to): the deals' payments (a cancelled or rejected deal's don't count). */
  async collected(from: Date, to: Date): Promise<string> {
    const r = await this.db.payment.aggregate({ where: { receivedAt: { gte: from, lt: to }, deal: live }, _sum: { amount: true } });
    return r._sum.amount?.toFixed(2) ?? "0.00";
  }

  /** Fresh leads with a salesperson and no action yet: the ones the SLA clock runs on. */
  slaRunning(scope: Prisma.LeadWhereInput) {
    return this.db.lead.findMany({
      where: listed({ AND: [scope, { stage: "FRESH", touched: false, ownedByTelesales: false, assignedAt: { not: null } }] }),
      select: { stage: true, touched: true, ownedByTelesales: true, assignedAt: true },
    });
  }

  /** client 29/11 · Near to Close with no action at all (a comment, a call, a stage…) since `before`: how many, and the first 100. */
  staleNearClose(scope: Prisma.LeadWhereInput, before: Date) {
    const where = listed({ AND: [scope, { stage: "NEAR_TO_CLOSE", activities: { none: { at: { gte: before }, kind: { not: TL_COMMENT } } } }] });
    return Promise.all([this.db.lead.count({ where }), this.db.lead.findMany({ where, ...LINE, orderBy: { updatedAt: "asc" } })]);
  }

  /**
   * client 29/11 · the leads with a salesperson since before `before` and nothing written on them by a person since (the
   * system's own lines don't count), the closed stages left out: how many, and the first 100.
   */
  idleLeads(scope: Prisma.LeadWhereInput, before: Date, skipped: readonly string[]) {
    const where = listed({ AND: [scope, {
      stage: { notIn: skipped as never }, assignedToId: { not: null }, assignedAt: { lt: before }, activities: { none: { at: { gte: before }, byUserId: { not: null }, kind: { not: TL_COMMENT } } }, // a comment for the TL isn't an action on the lead
    }] });
    return Promise.all([this.db.lead.count({ where }), this.db.lead.findMany({ where, ...LINE, orderBy: { assignedAt: "asc" } })]);
  }

  /** client 29/11 · the Done Deals over 500 m² closed in [from, to), biggest first. */
  bigDeals(from: Date, to: Date) {
    return this.db.deal.findMany({ where: { AND: [live, { space: { gt: BIG_DEAL_SPACE }, closedAt: { gte: from, lt: to } }] }, select: { id: true, code: true, company: true, space: true }, orderBy: { space: "desc" } });
  }

  /**
   * client 2/12 «تاريخ تحصيل الباقي»: the deals still being collected whose last collection's remainder is due by `day`
   * (a later collection replaces the answer, so only the last one counts).
   */
  async dealRests(day: Date) {
    const rows = await this.db.payment.findMany({
      where: { rest: { not: null }, restDueOn: { lte: day }, deal: { status: { in: ["APPROVED", "PARTIALLY_COLLECTED"] } } },
      select: { id: true, rest: true, restDueOn: true, deal: { select: { id: true, code: true, company: true, payments: { select: { id: true }, orderBy: [{ receivedAt: "desc" }, { createdAt: "desc" }], take: 1 } } } },
      orderBy: { restDueOn: "asc" },
    });
    return rows.filter((p) => p.deal.payments[0]?.id === p.id);
  }

  /** client 29/11 · the leads that moved from one salesperson to another in [from, to): the SLA's pulls and the hand reassigns. */
  moves(from: Date, to: Date) {
    return this.db.auditLog.findMany({
      where: { entity: "Lead", action: { in: ["auto-pull", "reassign"] }, at: { gte: from, lt: to } }, select: { entityId: true, action: true, before: true, after: true, at: true, userId: true }, orderBy: { at: "desc" },
    });
  }

  /** User id → his name (who did something in the audit log). */
  async userNames(userIds: string[]): Promise<Map<string, string>> {
    if (!userIds.length) return new Map();
    const rows = await this.db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true, employee: { select: { name: true } } } });
    return new Map(rows.map((u) => [u.id, u.employee?.name ?? u.email]));
  }

  leadsByIds(ids: string[]) {
    return this.db.lead.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, name: true } });
  }

  /** The late check-ins of the Cairo days from … to (both included), with their kind (the caller keeps those without an Excuse). */
  lateBetween(from: string, to: string) {
    return this.db.attendanceDay.findMany({
      where: { day: { gte: day(from), lte: day(to) }, lateMinutes: { gt: 0 } },
      select: { kind: true, lateMinutes: true, day: true, employee: { select: { name: true } } }, orderBy: [{ day: "desc" }, { lateMinutes: "desc" }],
    });
  }

  /**
   * client 2/12 · the teams' table, per salesperson: the units he brought in [from, to) (Unit.agentId), his Farming &
   * Approach done then, his tickets still open (whatever the period), his calls logged then, and the late check-ins of
   * the Cairo days fromDay … toDay (the caller keeps those without an Excuse); the leads he holds now.
   */
  teamActivity(employeeIds: string[], userIds: string[], w: { from: Date; to: Date; fromDay: string; toDay: string }) {
    const at = { gte: w.from, lt: w.to };
    return Promise.all([
      this.db.unit.groupBy({ by: ["agentId"], where: { agentId: { in: employeeIds }, createdAt: at, archivedAt: null }, _count: { _all: true } }),
      this.db.salesActivity.groupBy({ by: ["employeeId"], where: { employeeId: { in: employeeIds }, status: "done", at }, _count: { _all: true } }),
      this.db.ticket.groupBy({ by: ["fromUserId"], where: { fromUserId: { in: userIds }, status: { in: [...OPEN_TICKET_STATUSES] } }, _count: { _all: true } }),
      this.db.leadCall.groupBy({ by: ["byUserId"], where: { byUserId: { in: userIds }, at }, _count: { _all: true } }),
      this.db.attendanceDay.findMany({ where: { employeeId: { in: employeeIds }, day: { gte: day(w.fromDay), lte: day(w.toDay) }, lateMinutes: { gt: 0 } }, select: { employeeId: true, kind: true, lateMinutes: true } }),
      // client 2/12 «ليدز»: the leads he holds now (whatever the period), by «إجمالي الليدز في الشركة»'s rule (`openLead`)
      this.db.lead.groupBy({ by: ["assignedToId"], where: openLead({ assignedToId: { in: employeeIds } }), _count: { _all: true } }),
    ]);
  }

  /** The people holding one of these roles, by user id (the custody balances on the dashboard). */
  /** client 2/12 «دخل السيلز»: each salesperson's / Team Leader's commission account (under 21103). */
  salesAccounts() {
    return this.db.account.findMany({ where: { partyType: "sales", partyId: { not: null } }, select: { id: true, partyId: true } });
  }

  /** «صرف عمولة سيلز» vouchers dated in the Cairo days [from, to], by employee. */
  async commissionsPaid(from: string, to: string) {
    const moves = await this.db.treasuryMove.findMany({ where: { kind: "commission", date: { gte: day(from), lte: day(to) } }, select: { id: true } });
    return this.db.commissionPayout.groupBy({ by: ["employeeId"], where: { moveId: { in: moves.map((m) => m.id) } }, _sum: { amount: true } });
  }

  /** «صرف مرتبات» vouchers dated in the Cairo days [from, to]: each person's net, and his month's approved deduction lines (the KPI reward, 11.6). */
  async payrollPaid(from: string, to: string) {
    const moves = await this.db.treasuryMove.findMany({ where: { kind: "payroll", date: { gte: day(from), lte: day(to) } }, select: { id: true } });
    const runs = await this.db.payrollRun.findMany({ where: { moveId: { in: moves.map((m) => m.id) } }, select: { month: true, lines: { select: { userId: true, net: true } } } });
    const approvals = await this.db.deductionApproval.findMany({ where: { month: { in: runs.map((r) => r.month) } }, select: { month: true, lines: true } });
    return { runs, approvals };
  }

  async usersWithRoles(keys: readonly string[]) {
    const users = await this.db.user.findMany({
      where: { roles: { some: { role: { key: { in: [...keys] } } } }, employee: { isNot: null } },
      select: { id: true, employee: { select: { name: true } }, roles: { select: { role: { select: { key: true } } } } },
    });
    // in the order of `keys` (client 2/12: Nancy, Mokhtar, then Ahmed Ashraf), by the first of them each one holds
    const rank = (u: (typeof users)[number]) => Math.min(...u.roles.map((r) => keys.indexOf(r.role.key)).filter((i) => i >= 0));
    return users.sort((a, b) => rank(a) - rank(b));
  }

  campaigns() {
    return this.db.campaign.findMany({ where: { archivedAt: null }, select: { id: true, name: true, channel: true, startsOn: true, endsOn: true }, orderBy: { startsOn: "desc" } });
  }

  /** Employee id → name. */
  async names(employeeIds: string[]): Promise<Map<string, string>> {
    if (!employeeIds.length) return new Map();
    return new Map((await this.db.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, name: true } })).map((e) => [e.id, e.name]));
  }
}
