import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Prisma, PrismaClient } from "@places/db";
import type { CallActionInput, CallDraftView, CallLinesView, CallRowView, CallSheetDecision, CallSheetInput, CallSheetView, CallsPage, CallsQuery, CreateLead, CreatedLead } from "@places/contracts";
import { CALL_OUTCOME_LABEL, LEAD_STAGES, type CallOutcome, type CallSheetStatus, callLinesFromTable, callOnceKey, dayStart, localDate } from "@places/domain";
import { PRISMA } from "../../core/database/database.module";
import { AuditService } from "../../core/audit/audit.service";
import { NotificationsService } from "../../core/notifications/notifications.service";
import type { CurrentUser } from "../../core/auth/current-user.decorator";
import { ownedBy } from "../../core/authz/scope";
import { readTable, type UploadedSheet } from "../../core/http/import";
import { LeadsService } from "../leads/leads.service";
import { ListRequestsService } from "../inventory/list-requests.service";

const NO_ROW = "الرقم ده مش موجود", NO_SHEET = "الشيت ده مش موجود", LINK = "/calls";
const STAGE = new Map<string, string>(LEAD_STAGES.map((s) => [s.toUpperCase().replace(/ /g, "_"), s]));
const MAX_DRAFTS = 200;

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
  ) {}

  /** The sheets in the person's data scope; a TL / Operations may narrow to one person. */
  private sheetScope(me: CurrentUser, ownerId?: string): Prisma.CallSheetWhereInput {
    return { AND: [ownedBy(me, "ownerId") as Prisma.CallSheetWhereInput, ownerId ? { ownerId } : {}] };
  }

  async page(me: CurrentUser, q: CallsQuery, now = new Date()): Promise<CallsPage> {
    const canApprove = me.grants.can("calls", "approve");
    if (q.tab === "approvals" && !canApprove) throw new ForbiddenException("طلبات الموافقة للأوبريشن");
    const today = dayStart(localDate(now));
    const scope = this.sheetScope(me, q.ownerId);
    const sheetWhere: Prisma.CallSheetWhereInput = q.tab === "approvals" ? { source: "own", status: "pending" } : q.tab === "drafts" ? { id: "" } : { AND: [scope, { source: q.tab }] };
    const [calls, pending, sheetRows, owners] = await Promise.all([
      this.db.leadCall.count({ where: { byUserId: me.id, at: { gte: today } } }),
      this.db.callSheet.count({ where: canApprove ? { source: "own", status: "pending" } : { AND: [scope, { source: "own", status: "pending" }] } }),
      q.tab === "drafts" ? [] : this.db.callSheet.findMany({ where: sheetWhere, orderBy: { createdAt: "desc" }, take: 200 }),
      me.grants.scope === "own" ? [] : this.db.callSheet.findMany({ where: this.sheetScope(me), distinct: ["ownerId"], select: { ownerId: true } }),
    ]);
    const names = await this.names([...sheetRows.map((s) => s.ownerId), ...owners.map((o) => o.ownerId)]);
    const person = (id: string) => ({ id, name: names.get(id) ?? "—" });
    const progress = await this.progress(sheetRows.map((s) => s.id));
    const sheets: CallSheetView[] = sheetRows.map((s) => ({
      id: s.id, title: s.title, channel: s.channel, source: s.source === "own" ? "own" : "inventory", status: s.status as CallSheetStatus, reason: s.reason,
      owner: person(s.ownerId), createdAt: s.createdAt.toISOString(), done: progress.get(s.id)?.done ?? 0, total: progress.get(s.id)?.total ?? 0,
    }));
    const people = owners.map((o) => person(o.ownerId)).sort((a, b) => a.name.localeCompare(b.name, "ar"));
    const base = { today: calls, canApprove, pending, sheets, people };
    if (q.tab === "drafts") return { ...base, rows: null, drafts: await this.drafts(me, q) };
    // the rows of the approved sheets (Operations, on «طلبات موافقة», look into the waiting one they picked)
    const rowSheet: Prisma.CallSheetWhereInput = q.tab === "approvals" ? { source: "own", status: "pending", id: q.sheetId ?? "" } : { AND: [scope, { source: q.tab, status: "approved" }, q.sheetId ? { id: q.sheetId } : {}] };
    const where: Prisma.CallRowWhereInput = { sheet: rowSheet, ...(q.status === "done" ? { actedAt: { not: null } } : q.status === "todo" ? { actedAt: null } : {}) };
    const [rows, total] = await Promise.all([
      this.db.callRow.findMany({ where, orderBy: [{ sheet: { createdAt: "desc" } }, { line: "asc" }], skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { sheet: { select: { title: true, ownerId: true, createdAt: true } } } }),
      this.db.callRow.count({ where }),
    ]);
    const counted = new Set((await this.db.leadCall.findMany({ where: { once: { in: rows.map((r) => callOnceKey({ row: r.id }, now)) } }, select: { callRowId: true } })).map((c) => c.callRowId));
    const items: CallRowView[] = rows.map((r) => ({
      id: r.id, sheetId: r.sheetId, sheetTitle: r.sheet.title, phone: r.phone, name: r.name, company: r.company, outcome: r.outcome as CallOutcome | null, comment: r.comment,
      actedAt: r.actedAt?.toISOString() ?? null, leadId: r.leadId, sentAt: r.sheet.createdAt.toISOString(), countsToday: !counted.has(r.id), mine: r.sheet.ownerId === me.employeeId,
    }));
    return { ...base, rows: { items, total, page: q.page, pageSize: q.pageSize }, drafts: null };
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
   * «Draft leads»: the leads a TL / Operations sent him from the Taken back (LeadDraft.toId), while they are still his;
   * done once a call was counted on it since (a comment / action on the lead, LeadsService).
   */
  private async drafts(me: CurrentUser, q: CallsQuery): Promise<CallDraftView[]> {
    const rows = await this.db.leadDraft.findMany({
      where: { AND: [ownedBy(me, "toId") as Prisma.LeadDraftWhereInput, q.ownerId ? { toId: q.ownerId } : {}, { toId: { not: null }, decidedAt: { not: null }, lead: { archivedAt: null } }] },
      orderBy: { decidedAt: "desc" }, take: MAX_DRAFTS,
      select: { toId: true, decidedAt: true, lead: { select: { id: true, code: true, name: true, stage: true, assignedToId: true } } },
    });
    const live = rows.filter((r) => r.lead.assignedToId === r.toId);
    const latest = [...new Map(live.map((r) => [r.lead.id, r])).values()]; // newest decision first: one row per lead
    const since = latest.reduce((m, r) => (r.decidedAt! < m ? r.decidedAt! : m), new Date());
    const calls = latest.length ? await this.db.leadCall.findMany({ where: { leadId: { in: latest.map((r) => r.lead.id) }, at: { gte: since } }, select: { leadId: true, at: true } }) : [];
    const names = await this.names(latest.map((r) => r.toId!));
    const views = latest.map((r) => ({
      leadId: r.lead.id, code: r.lead.code, name: r.lead.name, stage: STAGE.get(r.lead.stage) ?? r.lead.stage, sentAt: r.decidedAt!.toISOString(),
      owner: { id: r.toId!, name: names.get(r.toId!) ?? "—" }, done: calls.some((c) => c.leadId === r.lead.id && c.at >= r.decidedAt!),
    }));
    return q.status ? views.filter((v) => v.done === (q.status === "done")) : views;
  }

  /** «ارفع شيت»: an Excel / CSV of numbers read into rows (nothing saved: the person checks them, then sends). */
  async parse(file: UploadedSheet | undefined): Promise<CallLinesView> {
    const t = await readTable(file);
    return callLinesFromTable(t.headers, t.rows);
  }

  /** «زوّد بنفسك»: his own sheet waits for Operations (Heba) before its rows show. */
  async addOwn(me: CurrentUser, input: CallSheetInput): Promise<{ id: string }> {
    if (!me.employeeId) throw new ForbiddenException("الكولز للسيلز");
    const sheet = await this.db.$transaction(async (tx) => {
      const s = await this.createSheet(tx, { ownerId: me.employeeId!, createdById: me.id, source: "own", status: "pending", listRequestId: null }, input);
      await this.audit.record({ module: "calls", entity: "CallSheet", entityId: s.id, action: "create", userId: me.id, after: { title: input.title, rows: input.rows.length, status: "pending" } }, tx);
      return s;
    });
    await this.notifications.notify({ event: "calls.approval", text: `${me.name} زوّد شيت أرقام «${input.title}» (${input.rows.length} رقم) · مستني موافقتك`, link: `${LINK}?tab=approvals&sheet=${sheet.id}` });
    return { id: sheet.id };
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
