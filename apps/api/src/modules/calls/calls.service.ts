import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Prisma, PrismaClient } from "@places/db";
import type { CallActionInput, CallDraftView, CallLinesView, CallResultInput, CallReviewInput, CallRowView, CallSendInput, CallSheetDecision, CallSheetInput, CallSheetView, CallsPage, CallsQuery, CreateLead, CreatedLead, DraftCallInput, QuickCallInput, UpdateLead } from "@places/contracts";
import { CALL_OUTCOME_LABEL, LEAD_STAGES, type CallOutcome, type CallSheetStatus, callLinesFromTable, callOnceKey, callsRange, dayStart, localDate, normalizePhone } from "@places/domain";
import { PRISMA } from "../../core/database/database.module";
import { AuditService } from "../../core/audit/audit.service";
import { NotificationsService } from "../../core/notifications/notifications.service";
import type { CurrentUser } from "../../core/auth/current-user.decorator";
import { ownedBy } from "../../core/authz/scope";
import { readTable, type UploadedSheet } from "../../core/http/import";
import { LeadsService } from "../leads/leads.service";
import { ListRequestsService } from "../inventory/list-requests.service";
import { NotActiveService } from "../inventory/not-active.service";

const NO_ROW = "الرقم ده مش موجود", NO_SHEET = "الشيت ده مش موجود", LINK = "/calls";
const STAGE = new Map<string, string>(LEAD_STAGES.map((s) => [s.toUpperCase().replace(/ /g, "_"), s]));
const MAX_DRAFTS = 200;
/** client 14/12: «+ رقم» goes into one sheet of his, open as long as he adds to it */
const BY_HAND = "اتضافت بإيدي";
const SELLERS = ["sales", "tl", "telesales"];

/**
 * Client 2/12 «الكولز»: each salesperson's Calls — the sheets the inventory team sent for his List request, the sheets
 * he added himself (Operations approve them first), and the Draft leads the Taken back sent him. An action on a row is
 * one call that day (LeadCall with its once-a-day key, domain callOnceKey): the KPI «calls», the Teams table «Calls» and
 * «مكالماتي» all count that log, so nothing else changes for them. His Team Leader sees his team's, Operations all
 * (the data scope, M-09 2.7); only the owner works his rows.
 */
@Injectable()
export class CallsService {
  constructor(
    @Inject(PRISMA) private readonly db: PrismaClient,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly leads: LeadsService,
    private readonly lists: ListRequestsService,
    private readonly notActive: NotActiveService,
  ) {}

  /** The sheets in the person's data scope; a TL / Operations may narrow to one person. */
  private sheetScope(me: CurrentUser, ownerId?: string): Prisma.CallSheetWhereInput {
    return { AND: [ownedBy(me, "ownerId") as Prisma.CallSheetWhereInput, ownerId ? { ownerId } : {}] };
  }

  async page(me: CurrentUser, q: CallsQuery, now = new Date()): Promise<CallsPage> {
    const canApprove = me.grants.can("calls", "approve"), canReview = me.grants.can("notactive", "approve"); // the results land in the Not Active: its approver reviews them (Manar)
    if (q.tab === "approvals" && !canApprove) throw new ForbiddenException("طلبات الموافقة للي معاه «الكولز: يوافق»");
    if (q.tab === "reviews" && !canReview) throw new ForbiddenException("المراجعة لمدير الانفنتوري");
    const today = dayStart(localDate(now));
    const scope = this.sheetScope(me, q.ownerId);
    const range = callsRange(q.from, q.to);
    const sheetWhere: Prisma.CallSheetWhereInput | null = q.tab === "approvals" ? { source: "own", status: "pending" } : q.tab === "drafts" || q.tab === "reviews" ? null : { AND: [scope, { source: q.tab }] };
    const [calls, pending, reviews, sheetRows, people, periodCalls] = await Promise.all([
      this.db.leadCall.count({ where: { byUserId: me.id, at: { gte: today } } }),
      this.db.callSheet.count({ where: canApprove ? { source: "own", status: "pending" } : { AND: [scope, { source: "own", status: "pending" }] } }),
      canReview ? this.db.callRow.count({ where: { review: "pending" } }) : 0,
      sheetWhere ? this.db.callSheet.findMany({ where: sheetWhere, orderBy: { createdAt: "desc" }, take: 200 }) : [],
      this.people(me),
      range ? this.periodCalls(me, q.ownerId, range) : null,
    ]);
    const names = await this.names(sheetRows.map((s) => s.ownerId));
    const person = (id: string) => ({ id, name: names.get(id) ?? people.find((p) => p.id === id)?.name ?? "—" });
    const progress = await this.progress(sheetRows.map((s) => s.id));
    const sheets: CallSheetView[] = sheetRows.map((s) => ({
      id: s.id, title: s.title, channel: s.channel, source: s.source === "own" ? "own" : "inventory", status: s.status as CallSheetStatus, reason: s.reason,
      owner: person(s.ownerId), createdAt: s.createdAt.toISOString(), done: progress.get(s.id)?.done ?? 0, total: progress.get(s.id)?.total ?? 0,
    }));
    const base = { today: calls, canApprove, pending, canReview, reviews, canSend: canReview || me.grants.can("inventory", "approve"), periodCalls, sheets, people };
    if (q.tab === "drafts") return { ...base, rows: null, drafts: await this.drafts(me, q, range) };
    // the rows of the approved sheets (on «طلبات موافقة», those of the waiting sheet picked; on «مراجعة», the results waiting for Manar)
    const rowSheet: Prisma.CallSheetWhereInput = q.tab === "approvals" ? { source: "own", status: "pending", id: q.sheetId ?? "" }
      : q.tab === "reviews" ? { AND: [this.sheetScope(me, q.ownerId), q.sheetId ? { id: q.sheetId } : {}] }
        : { AND: [scope, { source: q.tab, status: "approved" }, q.sheetId ? { id: q.sheetId } : {}] };
    const when: Prisma.CallRowWhereInput = !range ? {} : q.dateBy === "sent" ? { sheet: { createdAt: range } } : { actedAt: range };
    const where: Prisma.CallRowWhereInput = { AND: [{ sheet: rowSheet }, when, q.tab === "reviews" ? { review: "pending" } : {},
      q.status === "done" ? { actedAt: { not: null } } : q.status === "todo" ? { actedAt: null } : {}] };
    const [rows, total] = await Promise.all([
      this.db.callRow.findMany({ where, orderBy: q.tab === "reviews" ? [{ actedAt: "asc" }] : [{ sheet: { createdAt: "desc" } }, { line: "asc" }], skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { sheet: { select: { title: true, ownerId: true, createdAt: true, source: true } } } }),
      this.db.callRow.count({ where }),
    ]);
    const owners = await this.names(rows.map((r) => r.sheet.ownerId));
    const counted = new Set((await this.db.leadCall.findMany({ where: { once: { in: rows.map((r) => callOnceKey({ row: r.id }, now)) } }, select: { callRowId: true } })).map((c) => c.callRowId));
    const items: CallRowView[] = rows.map((r) => ({
      id: r.id, sheetId: r.sheetId, sheetTitle: r.sheet.title, phone: r.phone, name: r.name, company: r.company, outcome: r.outcome as CallOutcome | null, comment: r.comment,
      actedAt: r.actedAt?.toISOString() ?? null, leadId: r.leadId, sentAt: r.sheet.createdAt.toISOString(), countsToday: !counted.has(r.id), mine: r.sheet.ownerId === me.employeeId,
      fromInventory: r.sheet.source === "inventory", result: r.result, review: r.review as CallRowView["review"], reviewReason: r.reviewReason,
      owner: { id: r.sheet.ownerId, name: owners.get(r.sheet.ownerId) ?? "—" },
    }));
    return { ...base, rows: { items, total, page: q.page, pageSize: q.pageSize }, drafts: null };
  }

  /** The salespeople the filter offers: everyone selling in the person's data scope (none for his own). */
  private async people(me: CurrentUser) {
    if (me.grants.scope === "own") return [];
    return this.db.employee.findMany({
      where: { AND: [ownedBy(me, "id") as Prisma.EmployeeWhereInput, { user: { status: { not: "DISABLED" }, roles: { some: { role: { key: { in: SELLERS } } } } } }] },
      select: { id: true, name: true }, orderBy: { name: "asc" },
    });
  }

  /** Client 14/12: the calls in the range picked — the person picked, else everyone in the reader's scope (his own for a salesperson). */
  private async periodCalls(me: CurrentUser, ownerId: string | undefined, range: { gte?: Date; lt?: Date }) {
    const scope = me.grants.scope;
    const employees = ownerId ? [ownerId] : scope === "all" || scope === "dept" ? null : scope === "own" ? null : me.teamIds;
    let users: string[] | null = scope === "own" ? [me.id] : null;
    if (employees) {
      const allowed = scope === "own" ? employees.filter((e) => e === me.employeeId) : scope === "team" ? employees.filter((e) => me.teamIds.includes(e)) : employees;
      users = (await this.db.employee.findMany({ where: { id: { in: allowed } }, select: { userId: true } })).flatMap((e) => (e.userId ? [e.userId] : []));
    }
    return this.db.leadCall.count({ where: { at: range, ...(users ? { byUserId: { in: users } } : {}) } });
  }

  /** «اتعمل / الكل» per sheet («120 / 300»). */
  private async progress(sheetIds: string[]) {
    if (!sheetIds.length) return new Map<string, { done: number; total: number }>();
    const [all, done] = await Promise.all([
      this.db.callRow.groupBy({ by: ["sheetId"], where: { sheetId: { in: sheetIds } }, _count: { _all: true } }),
      this.db.callRow.groupBy({ by: ["sheetId"], where: { sheetId: { in: sheetIds }, actedAt: { not: null } }, _count: { _all: true } }),
    ]);
    const d = new Map(done.map((x) => [x.sheetId, x._count._all]));
    return new Map(all.map((x) => [x.sheetId, { total: x._count._all, done: d.get(x.sheetId) ?? 0 }]));
  }

  /**
   * «Draft leads»: the leads a TL / Operations sent him from the Taken back (LeadDraft.toId). Client 14/12: they wait
   * here (lead.draft «calls») until he moves one to his own leads; then it stays as history («اتحوّلت لليدز»). Done
   * once a call was counted on it since it reached him. `range`: by the day it reached him, or a day he called on it.
   */
  private async drafts(me: CurrentUser, q: CallsQuery, range: { gte?: Date; lt?: Date } | null): Promise<CallDraftView[]> {
    const rows = await this.db.leadDraft.findMany({
      where: { AND: [ownedBy(me, "toId") as Prisma.LeadDraftWhereInput, q.ownerId ? { toId: q.ownerId } : {}, { kind: "draft", toId: { not: null }, decidedAt: { not: null }, decision: { not: "telesales" }, lead: { archivedAt: null } },
        range && q.dateBy === "sent" ? { decidedAt: range } : {}] },
      orderBy: { decidedAt: "desc" }, take: MAX_DRAFTS,
      select: { toId: true, decidedAt: true, movedAt: true, lead: { select: { id: true, code: true, name: true, stage: true, assignedToId: true, draft: true } } },
    });
    const latest = [...new Map(rows.map((r) => [r.lead.id, r])).values()]; // newest decision first: one row per lead
    const waiting = (r: (typeof latest)[number]) => r.lead.draft === "calls" && r.lead.assignedToId === r.toId;
    const since = latest.reduce((m, r) => (r.decidedAt! < m ? r.decidedAt! : m), new Date());
    const calls = latest.length ? await this.db.leadCall.findMany({ where: { leadId: { in: latest.map((r) => r.lead.id) }, at: { gte: since } }, select: { leadId: true, at: true } }) : [];
    const names = await this.names(latest.map((r) => r.toId!));
    const views = latest.map((r) => ({
      leadId: r.lead.id, code: r.lead.code, name: r.lead.name, stage: STAGE.get(r.lead.stage) ?? r.lead.stage, sentAt: r.decidedAt!.toISOString(),
      owner: { id: r.toId!, name: names.get(r.toId!) ?? "—" }, done: calls.some((c) => c.leadId === r.lead.id && c.at >= r.decidedAt!),
      movedAt: waiting(r) ? null : (r.movedAt ?? r.decidedAt!).toISOString(),
      acted: calls.some((c) => c.leadId === r.lead.id && (!range || ((!range.gte || c.at >= range.gte) && (!range.lt || c.at < range.lt)))),
    }));
    return views
      .filter((v) => (q.status === "history" ? !!v.movedAt : !v.movedAt))
      .filter((v) => (q.status === "done" ? v.done : q.status === "todo" ? !v.done : true))
      .filter((v) => !range || q.dateBy === "sent" || v.acted)
      .map((v) => { const { acted, ...view } = v; void acted; return view; });
  }

  /** Client 14/12 · an action on a Draft lead from the Calls page: how the call went and his feedback, one call a day. */
  async draftAct(me: CurrentUser, leadId: string, a: DraftCallInput): Promise<void> {
    await this.mustOwnDraft(me, leadId);
    const text = [a.outcome ? `مكالمة (Draft leads): ${CALL_OUTCOME_LABEL[a.outcome]}` : "فيدباك (Draft leads)", a.feedback].filter(Boolean).join(" · ");
    await this.leads.addComment(me, leadId, { text });
  }

  /**
   * Client 14/12 «حوّلها لليدز بتاعتي»: what he edited saved first (the leads' own update: duplicates, M-09 fields),
   * then the lead leaves his «Draft leads» for his own leads; the Draft leads keep it as history.
   */
  async moveDraft(me: CurrentUser, leadId: string, edits: UpdateLead | undefined): Promise<{ id: string }> {
    await this.mustOwnDraft(me, leadId);
    if (edits) await this.leads.update(me, leadId, edits);
    await this.leads.leaveCallsDraft(me, leadId);
    return { id: leadId };
  }

  private async mustOwnDraft(me: CurrentUser, leadId: string) {
    const l = await this.db.lead.findFirst({ where: { id: leadId, draft: "calls", assignedToId: me.employeeId ?? "", archivedAt: null }, select: { id: true } });
    if (!l) throw new NotFoundException("الليد ده مش في الـ Draft leads بتاعتك");
  }

  /** «ارفع شيت»: an Excel / CSV of numbers read into rows (nothing saved: the person checks them, then sends). */
  async parse(file: UploadedSheet | undefined): Promise<CallLinesView> {
    const t = await readTable(file);
    return callLinesFromTable(t.headers, t.rows);
  }

  /** «ارفع شيت» (client 14/12): a whole sheet he adds waits for whoever holds «الكولز: يوافق» before its rows show. */
  async addOwn(me: CurrentUser, input: CallSheetInput): Promise<{ id: string }> {
    if (!me.employeeId) throw new ForbiddenException("الكولز للسيلز");
    const sheet = await this.db.$transaction(async (tx) => {
      const s = await this.createSheet(tx, { ownerId: me.employeeId!, createdById: me.id, source: "own", status: "pending", listRequestId: null }, input);
      await this.audit.record({ module: "calls", entity: "CallSheet", entityId: s.id, action: "create", userId: me.id, after: { title: input.title, rows: input.rows.length, status: "pending" } }, tx);
      return s;
    });
    const approvers = await this.db.user.findMany({ where: { status: "ACTIVE", OR: [
      { roles: { some: { role: { permissions: { some: { module: "calls", actions: { has: "approve" } } } } } } },
      { overrides: { some: { module: "calls", actions: { has: "approve" } } } },
    ] }, select: { id: true, overrides: { where: { module: "calls" }, select: { actions: true } } } });
    // a person whose own exception took «يوافق» away isn't asked
    const to = approvers.filter((u) => !u.overrides.length || u.overrides[0]!.actions.includes("approve")).map((u) => u.id).filter((id) => id !== me.id);
    if (to.length) await this.notifications.notify({ event: "calls.approval", text: `${me.name} رفع شيت أرقام «${input.title}» (${input.rows.length} رقم) · مستني موافقتك`, link: `${LINK}?tab=approvals&sheet=${sheet.id}`, userIds: to });
    return { id: sheet.id };
  }

  /** «+ رقم» (client 14/12): one line by hand — a number, a name or a company — shows at once in his «Added by me». */
  async addQuick(me: CurrentUser, input: QuickCallInput): Promise<{ id: string }> {
    if (!me.employeeId) throw new ForbiddenException("الكولز للسيلز");
    return this.db.$transaction(async (tx) => {
      const sheet = await tx.callSheet.findFirst({ where: { ownerId: me.employeeId!, source: "own", status: "approved", title: BY_HAND }, select: { id: true } })
        ?? await tx.callSheet.create({ data: { ownerId: me.employeeId!, createdById: me.id, source: "own", status: "approved", title: BY_HAND, decidedAt: new Date() }, select: { id: true } });
      const last = await tx.callRow.aggregate({ where: { sheetId: sheet.id }, _max: { line: true } });
      const row = await tx.callRow.create({ data: { sheetId: sheet.id, phone: input.phone ? normalizePhone(input.phone) || input.phone : "", name: input.name || null, company: input.company || null, line: (last._max.line ?? 0) + 1 }, select: { id: true } });
      await this.audit.record({ module: "calls", entity: "CallRow", entityId: row.id, action: "create", userId: me.id, after: { phone: input.phone ?? null, name: input.name ?? null, company: input.company ?? null } }, tx);
      return row;
    });
  }

  /**
   * Client 14/12 «From inventory»: Manar picks units (their owner's number) or Not Active rows and sends them to one
   * salesperson; they land in his Calls at once, and every row remembers where it came from for his result.
   */
  /** Client 14/12 · the salespeople Manar may send numbers to (her picker on the inventory and the Not Active). */
  sellers(me: CurrentUser) {
    if (!me.grants.can("inventory", "approve") && !me.grants.can("notactive", "approve")) throw new ForbiddenException("مش مسموحلك تبعت أرقام للكولز");
    return this.db.employee.findMany({
      where: { user: { status: "ACTIVE", roles: { some: { role: { key: { in: SELLERS } } } } } },
      select: { id: true, name: true }, orderBy: { name: "asc" },
    });
  }

  async send(me: CurrentUser, kind: "units" | "notactive", input: CallSendInput): Promise<{ id: string }> {
    const owner = await this.db.employee.findFirst({ where: { id: input.to, user: { status: { not: "DISABLED" }, roles: { some: { role: { key: { in: SELLERS } } } } } }, select: { id: true, userId: true } });
    if (!owner) throw new BadRequestException("اختار سيلز من القايمة");
    const lines = kind === "units" ? await this.notActive.unitsForCalls(input.ids) : await this.notActive.rowsForCalls(input.ids);
    const sheet = await this.db.$transaction(async (tx) => {
      const s = await tx.callSheet.create({ data: {
        ownerId: owner.id, createdById: me.id, source: "inventory", status: "approved", title: input.title, decidedAt: new Date(),
        rows: { create: lines.map((l, i) => ({ phone: l.phone, name: l.name, company: l.company, line: i + 1, ...(kind === "units" ? { unitId: l.id } : { notActiveRowId: l.id }) })) },
      }, select: { id: true } });
      await this.audit.record({ module: "calls", entity: "CallSheet", entityId: s.id, action: "create", userId: me.id, after: { title: input.title, rows: lines.length, from: kind, ownerId: owner.id } }, tx);
      return s;
    });
    if (owner.userId) await this.notifications.notify({ event: "calls.sent", text: `${me.name} بعتتلك ${lines.length} رقم من ${kind === "units" ? "الانفنتوري" : "الـ Not Active"} في الكولز («${input.title}»)`, link: `${LINK}?sheet=${sheet.id}`, userIds: [owner.userId] });
    return { id: sheet.id };
  }

  /** His answer on a number from the inventory (like Marwa's); one call that day; it waits for Manar's review. */
  async result(me: CurrentUser, id: string, a: CallResultInput, now = new Date()): Promise<{ counted: boolean }> {
    const out = await this.db.$transaction(async (tx) => {
      const r = await this.ownRow(me, id, tx);
      const sheet = await tx.callSheet.findUnique({ where: { id: r.sheetId }, select: { source: true } });
      if (sheet?.source !== "inventory") throw new BadRequestException("النتيجة دي لأرقام الانفنتوري بس");
      if (r.review === "approved") throw new BadRequestException("منار راجعت النتيجة دي خلاص");
      await tx.callRow.update({ where: { id }, data: { result: a.result, comment: a.feedback || r.comment, actedAt: now, review: "pending", reviewReason: null, reviewedById: null, reviewedAt: null } });
      const counted = await this.count(tx, me, id, now);
      await this.audit.record({ module: "calls", entity: "CallRow", entityId: id, action: "update", userId: me.id,
        before: { result: r.result, comment: r.comment }, after: { result: a.result, feedback: a.feedback ?? null, review: "pending", counted } }, tx);
      return { counted, phone: r.phone };
    });
    await this.notifications.notify({ event: "calls.review", text: `${me.name}: ${a.result} على ${out.phone || "رقم"} من الانفنتوري · مستني مراجعتك`, link: `${LINK}?tab=reviews` });
    return { counted: out.counted };
  }

  /** Client 14/12 · Manar's «نتايج الكولز» on her Not Active page: the salespeople's results waiting for her, oldest first. */
  async reviewsList(me: CurrentUser) {
    const rows = await this.db.callRow.findMany({ where: { review: "pending" }, orderBy: { actedAt: "asc" }, take: 500, include: { sheet: { select: { title: true, ownerId: true, createdAt: true, source: true } } } });
    const owners = await this.names(rows.map((r) => r.sheet.ownerId));
    return rows.map((r): CallRowView => ({
      id: r.id, sheetId: r.sheetId, sheetTitle: r.sheet.title, phone: r.phone, name: r.name, company: r.company, outcome: r.outcome as CallOutcome | null, comment: r.comment,
      actedAt: r.actedAt?.toISOString() ?? null, leadId: r.leadId, sentAt: r.sheet.createdAt.toISOString(), countsToday: false, mine: r.sheet.ownerId === me.employeeId,
      fromInventory: true, result: r.result, review: "pending", reviewReason: null, owner: { id: r.sheet.ownerId, name: owners.get(r.sheet.ownerId) ?? "—" },
    }));
  }

  /** Manar's review: approved, the result lands in the Not Active (NotActiveService.fromCalls); refused, he hears why. */
  async review(me: CurrentUser, id: string, d: CallReviewInput): Promise<void> {
    const ownerUser = await this.db.$transaction(async (tx) => {
      const r = await tx.callRow.findFirst({ where: { id, review: "pending" }, include: { sheet: { select: { ownerId: true } } } });
      if (!r) throw new NotFoundException("مفيش نتيجة مستنية مراجعة هنا");
      const owner = await tx.employee.findUnique({ where: { id: r.sheet.ownerId }, select: { name: true, userId: true } });
      const done = await tx.callRow.updateMany({ where: { id, review: "pending" }, data: { review: d.approve ? "approved" : "rejected", reviewReason: d.approve ? null : d.reason!, reviewedById: me.id, reviewedAt: new Date() } });
      if (!done.count) throw new BadRequestException("المراجعة دي اتعملت قبل كده");
      if (d.approve) {
        const unit = r.unitId ? (await this.notActive.unitsCodes([r.unitId]))[0] ?? null : null;
        await this.notActive.fromCalls(tx, me, { notActiveRowId: r.notActiveRowId, unitId: r.unitId, phone: r.phone, name: r.name, unit, sales: owner?.name ?? "—", status: r.result!, feedback: r.comment });
      }
      await this.audit.record({ module: "calls", entity: "CallRow", entityId: id, action: d.approve ? "approve" : "reject", userId: me.id, before: { review: "pending" }, after: { review: d.approve ? "approved" : "rejected", reason: d.reason ?? null } }, tx);
      return { user: owner?.userId ?? null, phone: r.phone, result: r.result };
    });
    if (ownerUser.user) await this.notifications.notify({ event: "calls.reviewed", link: `${LINK}?tab=inventory`, userIds: [ownerUser.user],
      text: d.approve ? `منار وافقت على ${ownerUser.result} على ${ownerUser.phone || "الرقم"}` : `منار رفضت ${ownerUser.result} على ${ownerUser.phone || "الرقم"}: ${d.reason}` });
  }

  /** The inventory team answers a List request with numbers: they land in the requester's Calls, approved as they come. */
  async fromListRequest(me: CurrentUser, listRequestId: string, input: CallSheetInput): Promise<{ id: string }> {
    const made = await this.db.$transaction(async (tx) => {
      const r = await this.lists.sendNumbers(tx, me, listRequestId, input.rows.length);
      const owner = await tx.employee.findFirst({ where: { userId: r.requestedBy }, select: { id: true } });
      if (!owner) throw new BadRequestException("اللي طلب الـ List ملوش ملف موظف");
      const s = await this.createSheet(tx, { ownerId: owner.id, createdById: me.id, source: "inventory", status: "approved", listRequestId }, input);
      await this.audit.record({ module: "calls", entity: "CallSheet", entityId: s.id, action: "create", userId: me.id, after: { title: input.title, rows: input.rows.length, listRequestId, ownerId: owner.id } }, tx);
      return { id: s.id, to: r.requestedBy };
    });
    await this.notifications.notify({ event: "list.sent", text: `شيت «${input.title}» وصلك في الكولز: ${input.rows.length} رقم`, link: `${LINK}?sheet=${made.id}`, userIds: [made.to] });
    return { id: made.id };
  }

  private createSheet(tx: Prisma.TransactionClient, s: { ownerId: string; createdById: string; source: string; status: string; listRequestId: string | null }, input: CallSheetInput) {
    return tx.callSheet.create({ data: {
      ...s, title: input.title, channel: input.channel || null,
      rows: { create: input.rows.map((r, i) => ({ phone: r.phone, name: r.name || null, company: r.company || null, line: i + 1 })) },
    }, select: { id: true } });
  }

  /** Operations approve (its rows show in his Calls) or refuse with a reason; he is told either way. */
  async decide(me: CurrentUser, id: string, d: CallSheetDecision): Promise<void> {
    const s = await this.db.callSheet.findUnique({ where: { id }, select: { ownerId: true, title: true, source: true } });
    if (!s || s.source !== "own") throw new NotFoundException(NO_SHEET);
    const status = d.approve ? "approved" : "rejected";
    await this.db.$transaction(async (tx) => {
      const done = await tx.callSheet.updateMany({ where: { id, status: "pending" }, data: { status, reason: d.approve ? null : d.reason!, decidedById: me.id, decidedAt: new Date() } });
      if (!done.count) throw new BadRequestException("القرار ده اتاخد قبل كده");
      await this.audit.record({ module: "calls", entity: "CallSheet", entityId: id, action: d.approve ? "approve" : "reject", userId: me.id, before: { status: "pending" }, after: { status, reason: d.reason ?? null } }, tx);
    });
    const owner = await this.db.employee.findUnique({ where: { id: s.ownerId }, select: { userId: true } });
    if (owner?.userId) await this.notifications.notify({
      event: "calls.decided", link: `${LINK}?tab=own`, userIds: [owner.userId],
      text: d.approve ? `شيت «${s.title}» اتوافق عليه · الأرقام في الكولز بتاعتك` : `شيت «${s.title}» اترفض: ${d.reason}`,
    });
  }

  /** The owner's row (another person's is a 404, like a row that isn't there); only an approved sheet's. */
  private async ownRow(me: CurrentUser, id: string, tx: Prisma.TransactionClient = this.db) {
    const r = await tx.callRow.findFirst({ where: { id, sheet: { ownerId: me.employeeId ?? "", status: "approved" } } });
    if (!r) throw new NotFoundException(NO_ROW);
    return r;
  }

  /** The action on a row: outcome and / or comment. One call a day for the row, however many actions (callOnceKey). */
  async act(me: CurrentUser, id: string, a: CallActionInput, now = new Date()): Promise<{ counted: boolean }> {
    return this.db.$transaction(async (tx) => {
      const r = await this.ownRow(me, id, tx);
      const data = { actedAt: now, ...(a.outcome ? { outcome: a.outcome } : {}), ...(a.comment ? { comment: a.comment } : {}) };
      await tx.callRow.update({ where: { id }, data });
      const counted = await this.count(tx, me, id, now);
      await this.audit.record({ module: "calls", entity: "CallRow", entityId: id, action: "update", userId: me.id,
        before: { outcome: r.outcome, comment: r.comment }, after: { outcome: a.outcome ? CALL_OUTCOME_LABEL[a.outcome] : r.outcome, comment: a.comment ?? r.comment, counted } }, tx);
      return { counted };
    });
  }

  private async count(tx: Prisma.TransactionClient, me: CurrentUser, rowId: string, at: Date) {
    const made = await tx.leadCall.createMany({ data: [{ callRowId: rowId, byUserId: me.id, at, once: callOnceKey({ row: rowId }, at) }], skipDuplicates: true });
    return made.count > 0;
  }

  /**
   * «حوّله ليد» (outcome «مهتم»): a new lead from the row (the form comes filled with its number, name, company and the
   * sheet's channel) — through the leads'
   * own create (routing, duplicates, M-09 fields); the row keeps the lead and counts as the day's call.
   */
  async toLead(me: CurrentUser, id: string, body: CreateLead): Promise<CreatedLead> {
    if (!me.grants.can("leads", "create")) throw new ForbiddenException("مش مسموحلك تضيف ليد");
    const r = await this.ownRow(me, id);
    if (r.leadId) throw new BadRequestException("الرقم ده اتحوّل ليد قبل كده");
    const lead = await this.leads.create(me, body);
    const now = new Date();
    await this.db.$transaction(async (tx) => {
      await tx.callRow.update({ where: { id }, data: { leadId: lead.id, outcome: "interested", actedAt: now } });
      const counted = await this.count(tx, me, id, now);
      await this.audit.record({ module: "calls", entity: "CallRow", entityId: id, action: "update", userId: me.id, before: { leadId: null }, after: { leadId: lead.id, outcome: CALL_OUTCOME_LABEL.interested, counted } }, tx);
    });
    return lead;
  }

  private async names(employeeIds: string[]) {
    const ids = [...new Set(employeeIds)];
    if (!ids.length) return new Map<string, string>();
    return new Map((await this.db.employee.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((e) => [e.id, e.name]));
  }
}
