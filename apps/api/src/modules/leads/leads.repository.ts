import { Inject, Injectable } from "@nestjs/common";
import { type Prisma, type PrismaClient, areaPool, lockRouting, saveRouting } from "@places/db";
import type { LeadFilters } from "@places/contracts";
import { LEAD_LIST_STAGES, QUALIFIED_STAGES, TL_COMMENT, dayStart, localDate, normalizePhone, type RoutingState } from "@places/domain";
import { PRISMA } from "../../core/database/database.module";

/**
 * Data access only: queries and writes, no business decisions. Keeping Prisma here means the service reads like
 * the requirements and the queries can be tuned (indexes, selects) without touching the rules.
 */
@Injectable()
export class LeadsRepository {
  constructor(@Inject(PRISMA) private readonly db: PrismaClient) {}

  /** `scope` is the caller's data scope (ownedBy), always ANDed in the query itself, never filtered afterwards. */
  list(scope: Prisma.LeadWhereInput, f: LeadQuery) {
    const where = leadWhere(scope, f);
    return this.db.$transaction([
      this.db.lead.findMany({ where, select: LEAD_ROW, orderBy: leadOrder(f), skip: (f.page - 1) * f.pageSize, take: f.pageSize }),
      this.db.lead.count({ where }),
    ]);
  }

  /** The KPI tiles and saved views' counts over the whole scope (one round trip). */
  /** `on`: the tab — a kind, or a channel over both kinds (client 2/12 «Safwat Deals»). */
  summary(scope: Prisma.LeadWhereInput, on: Prisma.LeadWhereInput, weekAgo: Date, twoWeeksAgo: Date, came?: { from: Date; to: Date } | null) {
    const inPeriod: Prisma.LeadWhereInput = came ? { createdAt: { gte: came.from, lt: came.to } } : {};
    const count = (w: Prisma.LeadWhereInput) => this.db.lead.count({ where: { AND: [scope, { archivedAt: null, draft: null }, on, OPEN_LEAD, inPeriod, w] } });
    return this.db.$transaction([
      // client 17/12: «Qualified» = at Interested · Showing · Meeting · Near to Close now
      count({}), count({ stage: "FRESH" }), count({ stage: { in: dbStages(QUALIFIED_STAGES) } }), count({ stage: "NO_ANSWER" }), count({ stage: "INTERESTED" }),
      count({ createdAt: { gte: weekAgo } }), count({ createdAt: { gte: twoWeeksAgo, lt: weekAgo } }),
    ]);
  }

  /** 14.5 · the stage tabs' counts over the same scope as the tiles. */
  stageCounts(scope: Prisma.LeadWhereInput, on: Prisma.LeadWhereInput) {
    return this.db.lead.groupBy({ by: ["stage"], where: { AND: [scope, { archivedAt: null, draft: null }, on, OPEN_LEAD] }, _count: { _all: true } });
  }

  /** Client 17/12 · the «Not Interested» card: every such lead, those waiting in the Draft Admin too (1.27). */
  notInterested(scope: Prisma.LeadWhereInput, on: Prisma.LeadWhereInput) {
    return this.db.lead.count({ where: { AND: [scope, { archivedAt: null, stage: "NOT_INTERESTED" }, on] } });
  }

  /** 14.6 · «التيم»: the Team Leader and the people under him. */
  /** The leads that were with this employee and moved on: every move writes `before.assignedToId` in the audit. */
  movedFrom(employeeId: string): Promise<string[]> {
    return this.db.auditLog.findMany({
      where: { module: "leads", entity: "Lead", before: { path: ["assignedToId"], equals: employeeId }, NOT: { after: { path: ["assignedToId"], equals: employeeId } } },
      select: { entityId: true }, distinct: ["entityId"],
    }).then((rows) => rows.map((r) => r.entityId));
  }

  /**
   * «Assign to»: the leads that were ever with this employee and left (the audit's `before`) or reached him by a move
   * (its `after`). The ones he has now are added by the query itself.
   */
  wentTo(employeeId: string): Promise<string[]> {
    return this.db.auditLog.findMany({
      where: { module: "leads", entity: "Lead", OR: [{ before: { path: ["assignedToId"], equals: employeeId } }, { after: { path: ["assignedToId"], equals: employeeId } }] },
      select: { entityId: true }, distinct: ["entityId"],
    }).then((rows) => rows.map((r) => r.entityId));
  }

  /** «Created by»: whoever entered the leads this person can see, by name. */
  async creators(scope: Prisma.LeadWhereInput) {
    const ids = await this.db.lead.findMany({ where: scope, select: { createdById: true }, distinct: ["createdById"] });
    return this.db.employee.findMany({ where: { userId: { in: ids.map((x) => x.createdById) } }, select: { userId: true, name: true }, orderBy: { name: "asc" } })
      .then((rows) => rows.map((r) => ({ id: r.userId, name: r.name })));
  }

  teamOf(teamLeaderId: string) {
    return this.db.employee.findMany({ where: { OR: [{ id: teamLeaderId }, { teamLeaderId }] }, select: { id: true } }).then((rows) => rows.map((r) => r.id));
  }

  /** People who hold leads (sales, TLs, Telesales), still active, within `where` (the caller's scope). */
  salespeople(where: Prisma.EmployeeWhereInput) {
    return this.db.employee.findMany({
      where: { AND: [where, { user: { status: { not: "DISABLED" }, roles: { some: { role: { key: { in: [...LEAD_HOLDERS] } } } } } }] },
      select: { id: true, name: true, user: { select: { roles: { select: { role: { select: { key: true } } } } } } }, orderBy: { name: "asc" },
    }).then((rows) => rows.map((r) => ({ id: r.id, name: r.name, roles: r.user.roles.map((x) => x.role.key) })));
  }

  /** The picked leads the caller may act on, with what the bulk bar compares (scope in the query). */
  batchState(scope: Prisma.LeadWhereInput, ids: string[]) {
    return this.db.lead.findMany({ where: { AND: [scope, { id: { in: ids }, archivedAt: null }] }, select: { id: true, stage: true, assignedToId: true } })
      .then((rows) => new Map(rows.map((r) => [r.id, r])));
  }

  /** «تصدير الليدز»: the list under the same scope, filters and sort (newest first by default), up to `limit` rows. */
  exportRows(scope: Prisma.LeadWhereInput, f: LeadQuery, limit: number) {
    return this.db.lead.findMany({ where: leadWhere(scope, f), select: { ...LEAD_ROW, email: true, channelType: true, company: { select: { name: true } } }, orderBy: leadOrder(f), take: limit });
  }

  /**
   * The rotation state (every area's cursor, everyone's skipped turns), locked until the transaction ends: two leads
   * created at the same moment would otherwise both read the same cursor and one turn would be lost (found by testing).
   * Today's (1.23): a new day starts from the top of the day's order. Shared with the worker's jobs (@places/db).
   */
  lockRouting(tx: Prisma.TransactionClient): Promise<RoutingState> {
    return lockRouting(tx, localDate(new Date()));
  }

  saveRouting(tx: Prisma.TransactionClient, state: RoutingState) {
    return saveRouting(tx, state);
  }

  /** Who may get a lead of `area` now, in today's rotation order (1.13 · 1.15 · 1.23), shared with the worker's jobs. */
  /** `type`: the lead's — its line's people only (client 17/12, sale / rent) */
  areaPool(tx: Prisma.TransactionClient, area: string, type?: string) {
    return areaPool(tx, area, localDate(new Date()), type);
  }

  /** A salesperson's account and their Team Leader's: who «owner» and «ownerTl» are in the lead rules. */
  ownerAccounts(employeeId: string) {
    return this.db.employee.findUnique({ where: { id: employeeId }, select: { name: true, userId: true, teamLeader: { select: { userId: true } } } });
  }

  /** People still working here, by user id (the rules name people: «مين يتبلّغ», 1.29). */
  activePeople() {
    return this.db.employee.findMany({ where: { user: { status: { not: "DISABLED" } } }, select: { userId: true, name: true }, orderBy: { name: "asc" } })
      .then((rows) => rows.map((r) => ({ id: r.userId, name: r.name })));
  }

  /** People with a role, still working here, by user id (the Telesales who receive No Answer leads). */
  activeWithRole(role: string) {
    return this.db.employee.findMany({ where: { user: { status: { not: "DISABLED" }, roles: { some: { role: { key: role } } } } }, select: { userId: true, name: true }, orderBy: { name: "asc" } })
      .then((rows) => rows.map((r) => ({ id: r.userId, name: r.name })));
  }

  /** The salespeople the routing table lists (the demo's «السيلز»): people with the sales role, still working here. */
  routingPeople() {
    return this.db.employee.findMany({
      where: { user: { status: { not: "DISABLED" }, roles: { some: { role: { key: "sales" } } } } },
      select: { id: true, name: true }, orderBy: { name: "asc" },
    });
  }

  campaigns() {
    return this.db.campaign.findMany({ select: { id: true, name: true, channel: true }, orderBy: { startsOn: "desc" } });
  }

  /** The Kanban: per stage the real count and the newest `perLane` rows, under the same scope and filters as the list. */
  board(scope: Prisma.LeadWhereInput, f: LeadQuery,stages: readonly string[], perLane: number) {
    const where = leadWhere(scope, f);
    return Promise.all([
      this.db.lead.groupBy({ by: ["stage"], where, _count: { _all: true } }),
      Promise.all(stages.map((stage) => this.db.lead.findMany({
        where: { AND: [where, { stage: stage as Prisma.LeadWhereInput["stage"] }] }, select: LEAD_ROW, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: perLane,
      }))),
    ]);
  }

  /** How many leads each tab has under the current filters (the tab itself set aside). */
  tabCounts(scope: Prisma.LeadWhereInput, f: LeadQuery, safwat: string) {
    // «Safwat Deals» (client 2/12): both kinds, that channel unless another one is filtered
    const open = { ...f, doneDeal: undefined };
    return Promise.all([this.db.lead.groupBy({ by: ["kind"], where: leadWhere(scope, { ...open, kind: undefined }), _count: { _all: true } }),
      f.channel && f.channel !== safwat ? 0 : this.db.lead.count({ where: leadWhere(scope, { ...open, kind: undefined, channel: safwat }) }),
      // «Done Deal» (client 10/12): both kinds
      this.db.lead.count({ where: leadWhere(scope, { ...f, kind: undefined, doneDeal: true }) })]);
  }

  /** One lead with its Activity (newest first). Out of the caller's scope it simply isn't found. */
  detail(scope: Prisma.LeadWhereInput, id: string) {
    return this.db.lead.findFirst({ where: { AND: [scope, { id, archivedAt: null }] }, select: LEAD_DETAIL });
  }

  /** What the client wants and the narrowing answers (2.12), when the lead is in the caller's scope. */
  clientNeed(scope: Prisma.LeadWhereInput, id: string, tx: Prisma.TransactionClient = this.db) {
    return tx.lead.findFirst({ where: { AND: [scope, { id, archivedAt: null }] }, select: { name: true, type: true, space: true, condition: true, budget: true, budgetUnit: true, area: true, answers: true } });
  }

  /** The units sent to the client (2.13): a unit sent again keeps its first time. */
  addSuggestedUnits(tx: Prisma.TransactionClient, leadId: string, unitIds: string[], byUserId: string) {
    return tx.leadUnit.createMany({ data: unitIds.map((unitId) => ({ leadId, unitId, byUserId })), skipDuplicates: true });
  }

  setAnswers(tx: Prisma.TransactionClient, id: string, answers: Prisma.InputJsonValue) {
    return tx.lead.update({ where: { id }, data: { answers } });
  }

  /** The id when the lead exists and is inside the caller's scope — the same rule as reading it. */
  findInScope(scope: Prisma.LeadWhereInput, id: string, tx: Prisma.TransactionClient = this.db) {
    return tx.lead.findFirst({ where: { AND: [scope, { id, archivedAt: null }] }, select: { id: true, name: true, firstActionAt: true, assignedToId: true } });
  }

  /** Pass `tx` when called inside a transaction: a second connection there can starve the pool under load. */
  employeeNames(ids: string[], tx: Prisma.TransactionClient = this.db) {
    return tx.employee.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
  }

  /**
   * «سجّل صفقة» (M-02): leads in scope that were ever Interested, with their company — and the leads pulled to the
   * Draft from someone in scope (`draftScope` on the stay's fromId), with that open stay (M-01 «السيلز يقدر يفتح صفقة
   * على ليده اللي في الـ Draft», 4 Nov meeting).
   */
  dealLeads(scope: Prisma.LeadWhereInput, draftScope: Prisma.LeadDraftWhereInput, id?: string) {
    const openDraft = { kind: "draft", decidedAt: null } satisfies Prisma.LeadDraftWhereInput;
    return this.db.lead.findMany({
      // client 14/12: every lead of his (a Done Deal one too, for another deal) and the Taken back ones he was pulled
      // from — never one in the Draft Admin
      where: { AND: [{ archivedAt: null, OR: [{ draft: null }, { draft: { not: "admin" } }] }, id ? { id } : {},
        // an empty scope (scope «all») inside OR makes Prisma match nothing: «all» needs no OR at all
        Object.keys(scope).length ? { OR: [scope, { draft: "draft", drafts: { some: { AND: [openDraft, { fromId: { not: null } }, draftScope] } } }] } : {}] },
      select: { id: true, code: true, name: true, channel: true, stage: true, qualified: true, assignedToId: true, createdAt: true, draft: true, company: { select: { name: true } },
        drafts: { where: openDraft, select: { id: true, fromId: true }, take: 1 } },
      orderBy: { updatedAt: "desc" }, take: 300,
    });
  }

  /** Telesales' «اللي بعتيها»: hers, not kept, with someone else or waiting — only what she entered, newest first. */
  sent(where: Prisma.LeadWhereInput, page: number, pageSize: number) {
    return this.db.$transaction([
      this.db.lead.findMany({ where, select: { id: true, code: true, name: true, phones: true, area: true, type: true, assignedToId: true, createdAt: true, stage: true }, orderBy: { createdAt: "desc" }, skip: (page - 1) * pageSize, take: pageSize }),
      this.db.lead.count({ where }),
    ]);
  }

  count(where: Prisma.LeadWhereInput) {
    return this.db.lead.count({ where });
  }

  userNames(userIds: string[]) {
    return this.db.employee.findMany({ where: { userId: { in: userIds } }, select: { userId: true, name: true } });
  }

  /** 1.33: the lead the note goes on, inside the writer's scope. */
  tlNoteTarget(scope: Prisma.LeadWhereInput, id: string) {
    return this.db.lead.findFirst({ where: { AND: [scope, { id, archivedAt: null }] }, select: { id: true, name: true, assignedToId: true, tlNote: true } });
  }

  setTlNote(tx: Prisma.TransactionClient, id: string, note: string | null, byUserId: string) {
    return tx.lead.update({ where: { id }, data: { tlNote: note, tlNoteAt: note ? new Date() : null, tlNoteById: note ? byUserId : null, tlNoteSeenAt: null } });
  }

  /** The salesperson opened the lead: the note leaves their «مهامي النهارده» (written once per note, not on every open). */
  markTlNoteSeen(id: string, noteAt: Date) {
    return this.db.lead.updateMany({ where: { id, OR: [{ tlNoteSeenAt: null }, { tlNoteSeenAt: { lt: noteAt } }] }, data: { tlNoteSeenAt: new Date() } });
  }

  addActivity(tx: Prisma.TransactionClient, leadId: string, kind: ActivityKind, text: string, byUserId: string | null) {
    return tx.leadActivity.create({ data: { leadId, kind, text, byUserId } });
  }

  /** The lead's audit trail: entries on the lead itself and on what belongs to it (comments, calls, duplicates). */
  auditCount(leadId: string) {
    return this.db.auditLog.count({ where: { module: "leads", OR: [{ entityId: leadId }, { after: { path: ["leadId"], equals: leadId } }] } });
  }

  auditFor(leadId: string) {
    return this.db.auditLog.findMany({
      where: { module: "leads", OR: [{ entityId: leadId }, { after: { path: ["leadId"], equals: leadId } }] },
      select: { id: true, entity: true, action: true, userId: true, before: true, after: true, at: true }, orderBy: { at: "desc" },
    });
  }

  /** A Visit / Meeting with the units picked (1.9). */
  addVisit(tx: Prisma.TransactionClient, leadId: string, v: { kind: string; at: Date; extra: string | null; unitIds: string[] }, byUserId: string) {
    return tx.leadVisit.create({ data: { leadId, kind: v.kind, at: v.at, extra: v.extra, byUserId, units: { create: v.unitIds.map((unitId) => ({ unitId })) } } });
  }

  findVisit(tx: Prisma.TransactionClient, leadId: string, visitId: string) {
    return tx.leadVisit.findFirst({ where: { id: visitId, leadId }, select: { id: true, kind: true, at: true, extra: true, outcome: true, postponeStatus: true, units: { select: { unitId: true } } } });
  }

  /** «تعديل الميعاد»: a new time means a new Alarm. */
  updateVisit(tx: Prisma.TransactionClient, visitId: string, v: { kind: string; at: Date; extra: string | null; unitIds: string[] }, timeChanged: boolean) {
    return tx.leadVisit.update({ where: { id: visitId }, data: {
      kind: v.kind, at: v.at, extra: v.extra, ...(timeChanged ? { alarmedAt: null } : {}),
      units: { deleteMany: {}, create: v.unitIds.map((unitId) => ({ unitId })) },
    } });
  }

  /** Marked once: a second click (or two tabs) can't mark it again. */
  markVisit(tx: Prisma.TransactionClient, visitId: string, outcome: "done" | "not_done") {
    return tx.leadVisit.updateMany({ where: { id: visitId, outcome: null }, data: { outcome } });
  }

  setStage(tx: Prisma.TransactionClient, id: string, stage: string, qualified: boolean) {
    return tx.lead.update({ where: { id }, data: { stage: stage as never, qualified } });
  }

  addCall(tx: Prisma.TransactionClient, leadId: string, byUserId: string) {
    return tx.leadCall.create({ data: { leadId, byUserId } });
  }

  /** A call for an action on a lead the Taken back sent to this person (client 2/12); `once` keeps it to one a day. */
  async draftCall(tx: Prisma.TransactionClient, leadId: string, employeeId: string, byUserId: string, at: Date, once: string) {
    const sent = await tx.leadDraft.findFirst({ where: { leadId, toId: employeeId, decidedAt: { not: null } }, select: { id: true } });
    if (sent) await tx.leadCall.createMany({ data: [{ leadId, byUserId, at, once }], skipDuplicates: true });
  }

  /** Only the first call is the one the 30-minute KPI looks at. */
  markFirstCall(tx: Prisma.TransactionClient, id: string, at: Date) {
    return tx.lead.updateMany({ where: { id, firstCallAt: null }, data: { firstCallAt: at } });
  }

  dailyCalls(userId: string, day: string) {
    return this.db.dailyCalls.findUnique({ where: { userId_day: { userId, day } } });
  }

  telesalesLeadSince(createdById: string, channel: string, since: Date) {
    return this.db.lead.count({ where: { createdById, channel, createdAt: { gte: since } } }).then((n) => n > 0);
  }

  countCalls(byUserId: string, since: Date) {
    return this.db.leadCall.count({ where: { byUserId, at: { gte: since } } });
  }

  /**
   * Any action by the salesperson stops the SLA clock (M-01 «3 ساعات من غير أي أكشن»); only the first one is kept.
   * Only the one who holds the lead: a Team Leader's or Operations' comment doesn't stop their salesperson's clock.
   */
  markActed(tx: Prisma.TransactionClient, id: string, at: Date, byEmployeeId: string | null) {
    if (!byEmployeeId) return { count: 0 };
    return tx.lead.updateMany({ where: { id, firstActionAt: null, assignedToId: byEmployeeId }, data: { firstActionAt: at, touched: true } });
  }

  /** `except`: the lead being edited — its own mobiles aren't a duplicate of itself. */
  findByPhone(phones: string[], except?: string, tx: Prisma.TransactionClient = this.db) {
    return tx.lead.findFirst({ where: { phones: { hasSome: phones }, archivedAt: null, ...(except ? { id: { not: except } } : {}) }, select: { id: true, code: true } });
  }

  /** The live leads (other than `except`) that have any of these mobiles, with only those of their mobiles. */
  async leadsWithPhones(phones: string[], except: string, tx: Prisma.TransactionClient) {
    const rows = await tx.lead.findMany({ where: { phones: { hasSome: phones }, archivedAt: null, id: { not: except } }, select: { id: true, code: true, phones: true } });
    return rows.map((r) => ({ ...r, phones: r.phones.filter((p) => phones.includes(p)) }));
  }

  /** What «تعديل البيانات» changes, when the lead is in the caller's scope (M-01 «تعديل البيانات»). */
  editable(scope: Prisma.LeadWhereInput, id: string, tx: Prisma.TransactionClient) {
    return tx.lead.findFirst({ where: { AND: [scope, { id, archivedAt: null }] },
      select: { id: true, code: true, name: true, kind: true, phones: true, email: true, whatsappUsername: true, channel: true, area: true, type: true, propertyType: true, space: true, condition: true, budget: true, budgetUnit: true, phoneOwner: true, brokerCompany: true, note: true, company: { select: { name: true } } } });
  }

  /** Every arrival counts for its channel / campaign, the duplicate ones too (M-04 Q22). */
  addArrival(tx: Prisma.TransactionClient, a: { leadId: string; channel: string; campaignId: string | null; duplicate: boolean; byUserId: string }) {
    return tx.leadArrival.create({ data: a });
  }

  addDuplicate(tx: Prisma.TransactionClient, d: { leadId: string; arrivalId: string; data: Prisma.InputJsonValue; byUserId: string }) {
    return tx.leadDuplicate.create({ data: d });
  }

  /** Operations' queue: duplicates still waiting for a decision, oldest first. */
  pendingDuplicates() {
    return this.db.leadDuplicate.findMany({ where: { decidedAt: null, lead: { archivedAt: null } }, select: DUPLICATE_ROW, orderBy: { at: "asc" } });
  }

  /** The Telesales who receives (the rules' user id), else the first one by name; still working here (1.27). */
  telesalesEmployee(userId: string | null) {
    const active = { user: { status: { not: "DISABLED" as const }, roles: { some: { role: { key: "telesales" } } } } };
    return this.db.employee.findFirst({ where: userId ? { ...active, userId } : active, select: { id: true, name: true }, orderBy: { name: "asc" } });
  }

  /** The Draft Admin still waiting for a decision (not reviewed): the Alarm (1.27). */
  draftAdminWaiting() {
    return this.db.leadDraft.findMany({ where: { kind: "admin", decidedAt: null, keptAt: null, lead: { archivedAt: null } }, select: { at: true } });
  }

  /** How many leads wait in a Draft tab (1.26 · 1.27). */
  openDrafts(kind: string) {
    return this.db.leadDraft.count({ where: { kind, decidedAt: null, lead: { archivedAt: null } } });
  }

  /** A Draft tab: every open stay with its lead, the newest first (demo), and the lead's last touch by a person. */
  /** A Draft tab's open rows; `f` = the leads list's filters on their leads (client 14/12). */
  drafts(kind: string, f?: LeadQuery) {
    return this.db.leadDraft.findMany({
      where: { kind, decidedAt: null, lead: f ? leadWhere({}, { ...f, inDraft: true }) : { archivedAt: null } }, orderBy: { at: "desc" },
      select: { id: true, at: true, fromId: true, days: true, keptAt: true, lead: { select: {
        id: true, code: true, name: true, stage: true, kind: true, area: true, assignedAt: true, createdAt: true, company: { select: { name: true } },
        activities: { where: { byUserId: { not: null }, kind: { not: TL_COMMENT } }, select: { at: true }, orderBy: { at: "desc" }, take: 1 }, // a comment for the TL isn't the salesperson's touch
      } } },
    });
  }

  openDraft(tx: Prisma.TransactionClient, id: string) {
    return tx.leadDraft.findFirst({ where: { id, decidedAt: null, lead: { archivedAt: null } }, select: { id: true, kind: true, fromId: true, keptAt: true, stage: true, lead: { select: { id: true, name: true, area: true, type: true } } } });
  }

  /** New Leads from Telesales that Operations hasn't routed yet (1.17), oldest first; `still`: the lead still as she sent it. */
  pendingNewLeads(still: Prisma.LeadWhereInput) {
    return this.db.lead.findMany({
      where: { AND: [still, { newLeadRequestedAt: { not: null }, newLeadRoutedAt: null }] },
      select: { id: true, code: true, name: true, area: true, newLeadRequestedAt: true, newLeadRequestedById: true }, orderBy: { newLeadRequestedAt: "asc" },
    });
  }

  duplicate(tx: Prisma.TransactionClient, id: string) {
    return tx.leadDuplicate.findFirst({ where: { id, lead: { archivedAt: null } }, select: DUPLICATE_ROW });
  }

  /** Only the first decision wins: two people deciding at once can't both apply theirs. */
  claimDuplicate(tx: Prisma.TransactionClient, id: string, decidedById: string, decision: Prisma.InputJsonValue) {
    return tx.leadDuplicate.updateMany({ where: { id, decidedAt: null }, data: { decidedAt: new Date(), decidedById, decision } });
  }

  updateLead(tx: Prisma.TransactionClient, id: string, data: Prisma.LeadUncheckedUpdateInput) {
    return tx.lead.update({ where: { id }, data });
  }

  campaignNames(ids: string[]) {
    return this.db.campaign.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
  }

  /** The names of the companies on the leads in this scope (the «تقصد» suggestions). */
  async companyNamesInScope(scope: Prisma.LeadWhereInput) {
    const rows = await this.db.company.findMany({ where: { leads: { some: { AND: [scope, { archivedAt: null, draft: null }] } } }, select: { name: true } });
    return rows.map((c) => c.name);
  }

  salesForArea(area: string) {
    return this.db.setting.findUnique({ where: { key: `routing:${area}` } });
  }

  nextCode(tx: Prisma.TransactionClient) {
    return tx.$queryRaw<Array<{ n: bigint }>>`SELECT nextval('sales.lead_code_seq') AS n`; // created by a migration
  }
}

/** Role keys of the people a lead can be assigned to (seed-data/roles.json). */
const LEAD_HOLDERS = ["sales", "tl", "telesales"] as const;

const LEAD_ROW = {
  id: true, code: true, name: true, phones: true, whatsappUsername: true, area: true, type: true, propertyType: true, space: true, budget: true, budgetUnit: true, phoneOwner: true, brokerCompany: true, channel: true, referrerName: true, stage: true, qualified: true, touched: true, ownedByTelesales: true, kind: true,
  assignedToId: true, assignedAt: true, arrivedAt: true, createdAt: true, campaign: { select: { id: true, name: true } }, company: { select: { name: true } },
} satisfies Prisma.LeadSelect;
export type LeadRecord = Prisma.LeadGetPayload<{ select: typeof LEAD_ROW }>;

const LEAD_DETAIL = {
  ...LEAD_ROW, email: true, condition: true, note: true, post: true, channelType: true, firstCallAt: true, noAnswerCount: true, rotation: true, firstActionAt: true,
  newLeadRequestedAt: true, newLeadRoutedAt: true, tlNote: true, tlNoteAt: true, tlNoteById: true, commentsFrom: true, createdById: true,
  company: { select: { name: true } }, _count: { select: { deals: true } },
  activities: { select: { id: true, kind: true, text: true, byUserId: true, at: true }, orderBy: [{ at: "desc" }, { id: "desc" }] },
  visits: { select: { id: true, kind: true, at: true, extra: true, outcome: true, postponeStatus: true, postponeReason: true, units: { select: { unit: { select: { id: true, code: true, project: true, space: true } } } } }, orderBy: [{ at: "desc" }, { id: "desc" }] },
} satisfies Prisma.LeadSelect;
export type LeadDetailRecord = Prisma.LeadGetPayload<{ select: typeof LEAD_DETAIL }>;

/** What a line of Activity is about (the column is text; these are the kinds the flows write). */
export type ActivityKind = "comment" | "stage" | "assign" | "call" | "visit" | "meeting" | "whatsapp" | "duplicate" | "edit" | "tl_comment";

const DUPLICATE_ROW = {
  id: true, at: true, byUserId: true, data: true, decidedAt: true,
  lead: { select: {
    id: true, code: true, name: true, phones: true, area: true, type: true, space: true, budget: true, channel: true, assignedToId: true,
    company: { select: { name: true } }, campaign: { select: { id: true, name: true } },
  } },
} satisfies Prisma.LeadDuplicateSelect;
export type DuplicateRecord = Prisma.LeadDuplicateGetPayload<{ select: typeof DUPLICATE_ROW }>;

/**
 * The list's filters; `phoneSearch` / `companySearch` false (M-09: the field is hidden from the caller): the search
 * doesn't look at it. `team`: the «التيم» filter's people (the service reads them from `teamLeaderId`).
 */
export type LeadQuery = LeadFilters & { inDraft?: boolean; phoneSearch?: boolean; companySearch?: boolean; team?: string[]; movedFrom?: string[]; wentTo?: string[]; companyIds?: string[] };

/** 0.15: the column clicked, across every page (empty budgets last either way); then newest first, the id keeps pages stable. */
function leadOrder(f: LeadQuery): Prisma.LeadOrderByWithRelationInput[] {
  const dir = f.dir ?? "asc";
  const by: Prisma.LeadOrderByWithRelationInput[] = !f.sort ? []
    : f.sort === "budget" ? [{ budget: { sort: dir, nulls: "last" } }]
      : [{ [f.sort]: dir }];
  return [...by, { createdAt: "desc" }, { id: "desc" }];
}

/** Client 2/12: a Done Deal lead is a client now; the leads page (list, board, tabs, tiles, export) leaves it out (domain isOpenLead). */
const dbStages = (s: readonly string[]) => s.map((x) => x.toUpperCase().replace(/ /g, "_")) as never;
const OPEN_LEAD: Prisma.LeadWhereInput = { stage: { in: LEAD_LIST_STAGES.map((s) => s.toUpperCase().replace(/ /g, "_")) as never } };

function leadWhere(scope: Prisma.LeadWhereInput, f: LeadQuery): Prisma.LeadWhereInput {
  // a mobile typed any way («+20 100 …», «0100-…»): leads keep it as 01x…, as the clients' search already does
  const digits = f.q ? normalizePhone(f.q) ?? f.q.replace(/\D/g, "") : "";
  return {
    // a lead in a Draft tab shows only there (1.26, demo): not in the list, the board or the counts
    // the cancel reason also finds the cancelled leads still waiting in the Draft Admin for Operations' decision
    // client 10/12: the «Done Deal» tab is the leads at Done Deal (they leave the list for it, client 2/12)
    // `inDraft` (client 14/12): the archive tabs filter their own leads — in a Draft, whatever their stage
    AND: [scope, f.inDraft ? { archivedAt: null } : f.doneDeal ? { stage: "DONE_DEAL" } : OPEN_LEAD, // client 17/12: «Not Interested» shows those in the Draft Admin too (they wait there for Operations, 1.27)
      f.inDraft || f.cancelReason || f.stage === "Not Interested" ? { archivedAt: null } : { archivedAt: null, draft: null },
      f.stageGroup === "qualified" ? { stage: { in: dbStages(QUALIFIED_STAGES) } } : {},
      f.stage ? { stage: f.stage.toUpperCase().replace(/ /g, "_") as Prisma.LeadWhereInput["stage"] } : {},
      f.kind ? { kind: f.kind === "broker" ? "BROKER" : "CLIENT" } : {},
      // 14.6: the area typed or picked, any part of its name
      f.area ? { area: { contains: f.area, mode: "insensitive" } } : {}, f.channel ? { channel: f.channel } : {}, f.channelType ? { channelType: f.channelType } : {}, f.campaignId ? { campaignId: f.campaignId } : {},
      f.assignedToId?.length ? { assignedToId: { in: f.assignedToId } } : {}, f.team ? { assignedToId: { in: f.team } } : {},
      f.propertyType ? { propertyType: f.propertyType } : {}, f.qualified !== undefined ? { qualified: f.qualified } : {},
      // the whole mobile (the GIN index), any part of the name or the company's name, the company's number, or the code typed in any case («l-1001»)
      f.q ? { OR: [{ name: { contains: f.q, mode: "insensitive" } }, { code: f.q.toUpperCase() }, ...(digits.length >= 10 && f.phoneSearch !== false ? [{ phones: { has: digits } }] : []),
        // `companyIds`: the companies whose name holds the search spelled either way (the service's, @places/domain)
        ...(f.companySearch !== false ? [{ companyId: { in: f.companyIds ?? [] } }, { company: { number: f.q } }, { brokerCompany: { contains: f.q, mode: "insensitive" as const } }] : [])] } : {},
      // Cairo days, «to» included: up to the start of the next day
      f.from || f.to ? { createdAt: days(f.from, f.to) } : {},
      // the client's list (22 Nov)
      f.type ? { type: f.type } : {}, f.company ? { company: { name: { contains: f.company, mode: "insensitive" } } } : {},
      f.spaceMin !== undefined || f.spaceMax !== undefined ? { space: { gte: f.spaceMin, lte: f.spaceMax } } : {},
      f.budgetMin || f.budgetMax ? { budget: { gte: f.budgetMin, lte: f.budgetMax } } : {},
      // «Duplicated»: its number came in again (a duplicate arrival, 1.5), whatever Operations decided about it
      f.duplicated === undefined ? {} : f.duplicated ? { arrivals: { some: { duplicate: true } } } : { arrivals: { none: { duplicate: true } } },
      f.createdById ? { createdById: f.createdById } : {},
      f.assignedFrom || f.assignedTo ? { assignedAt: days(f.assignedFrom, f.assignedTo) } : {},
      // «Assign from»: it was with that salesperson (the service read which leads from the audit) and isn't any more
      f.movedFrom ? { id: { in: f.movedFrom }, OR: [{ assignedToId: null }, { assignedToId: { not: f.previousOwnerId } }] } : {},
      // «Assign to»: with that salesperson now, or at some point before (the service read which from the audit)
      f.wentTo && f.wentToId ? { OR: [{ assignedToId: f.wentToId }, { id: { in: f.wentTo } }] } : {},
      // «Action date» / «Last action»: a person (not the system) did something on it, that kind, in those days
      f.actionFrom || f.actionTo || f.action ? { activities: { some: {
        // Nancy 16/12: the TL's comments aren't the salesperson's actions (nor seen by him)
        byUserId: { not: null }, kind: f.action ? f.action : { not: TL_COMMENT }, ...(f.actionFrom || f.actionTo ? { at: days(f.actionFrom, f.actionTo) } : {}),
      } } } : {},
      // the reason picked with Cancellation (client, 22 Nov)
      f.cancelReason ? { cancelReason: f.cancelReason } : {},
      // the dashboard's Showings / Meetings (as it counts them: held or not marked yet, not «ما اتعملتش»)
      f.visit || f.visitFrom || f.visitTo ? { visits: { some: {
        ...(f.visit ? { kind: f.visit } : {}), ...(f.visitFrom || f.visitTo ? { at: days(f.visitFrom, f.visitTo) } : {}),
        OR: [{ outcome: null }, { outcome: { not: "not_done" } }],
      } } } : {}],
  };
}

/** Cairo days, both included: from the start of the first up to the start of the day after the last. */
const days = (from?: string, to?: string) => ({ ...(from ? { gte: dayStart(from) } : {}), ...(to ? { lt: dayStart(nextDay(to)) } : {}) });

const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
