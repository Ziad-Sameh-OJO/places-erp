import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, type OnApplicationBootstrap } from "@nestjs/common";
import type { Prisma, PrismaClient } from "@places/db";
import { UNKNOWN_CATEGORY, activeValues, type AddedCompany, type CompanyFilters, type CompanyRow, type CompanySheet, type CompanyUpdate, type NewCompany, type PendingCompany } from "@places/contracts";
import { OUTBOUND_WINDOW_DAYS, contractEndingWindow, keepsCompaniesSheet, localDate, nameContains, sameName, similarNames } from "@places/domain";
import { EXPORT_LIMIT } from "../../core/http/excel";
import { PRISMA } from "../../core/database/database.module";
import { AuditService } from "../../core/audit/audit.service";
import { NotificationsService } from "../../core/notifications/notifications.service";
import type { CurrentUser } from "../../core/auth/current-user.decorator";
import { needPart } from "../../core/authz/parts";
import { SettingsService } from "../settings/settings.service";
import { CompaniesRepository } from "./companies.repository";

const KEEPERS_ONLY = "شيت الشركات بيضيف فيه ويعدّله Telesales والـ Office Manager بس";

/**
 * 1.20 · «شيت الشركات» (M-01 2.1, 6.1): the sheet by category, Telesales' Outbound companies (KPI: 15 a week), and the
 * companies written on leads that aren't in the sheet yet, which Telesales adds with their category.
 */
/** A company added from a lead with no category picked (client 14/12): the settings list's own «others». */
const DEFAULT_CATEGORY = "others";

@Injectable()
export class CompaniesService implements OnApplicationBootstrap {
  private readonly log = new Logger(CompaniesService.name);

  constructor(
    @Inject(PRISMA) private readonly db: PrismaClient,
    private readonly repo: CompaniesRepository,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly settings: SettingsService,
  ) {}

  async sheet(me: CurrentUser, f: CompanyFilters): Promise<CompanySheet> {
    const since = new Date(Date.now() - OUTBOUND_WINDOW_DAYS * 864e5);
    const [[rows, total], counts, settings, outbound] = await Promise.all([this.repo.page(f, ending(f), await this.matching(f.q)), this.repo.categoryCounts(), this.settings.all(), this.repo.outboundSince(me.id, since)]);
    const byCat = new Map(counts.map((c) => [c.category, c._count._all]));
    return {
      items: rows.map(toRow), total, page: f.page, pageSize: f.pageSize, outboundThisWeek: outbound,
      categories: activeValues(settings.companyCategories).map((name) => ({ name, count: byCat.get(name) ?? 0 })),
    };
  }

  /** 1.21 · the report as Excel (M-01 6.1): the same filters as the screen, audited. */
  async exportRows(me: CurrentUser, f: CompanyFilters) {
    // the sheet is for whoever may see it («leads: import», the controller's GET): «leads: export» alone isn't a way around that
    if (!me.grants.can("leads", "import")) throw new ForbiddenException("شيت الشركات مش من حقك تشوفه");
    needPart(me, "leads", "companiesSheet"); // client 16/12 (Nancy): nor with the sheet's page closed for him
    const rows = await this.repo.all(f, ending(f), await this.matching(f.q), EXPORT_LIMIT);
    await this.audit.record({ module: "leads", entity: "Company", entityId: "report", action: "export", userId: me.id, after: { rows: rows.length, category: f.category ?? null, endingWithin: f.endingWithin ?? null } });
    return rows.map(toRow);
  }

  /** The new-lead form's «اكتب أو اختار من شيت الشركات»: the names that hold what was typed, spelled either way. */
  async names(q: string) {
    return q ? (await this.repo.nameList()).filter((c) => nameContains(c.name, q)).slice(0, 10).map((c) => c.name) : [];
  }

  /** «تقصد: …؟» / «فيه شركة اسمها قريب» (client, 22 Nov): the sheet's names closest to what was typed. */
  async similar(q: string) {
    return q ? similarNames(q, (await this.repo.nameList()).map((c) => c.name)) : [];
  }

  /** The ids of the companies whose name holds `q` however it's spelled (the leads' and the sheet's «بحث»). */
  async matchingIds(q: string) {
    return (await this.repo.nameList()).filter((c) => nameContains(c.name, q)).map((c) => c.id);
  }

  /** The company in the sheet with this name, spelled either way («اعمار مصر» is «إعمار مصر»). */
  async byName(tx: Prisma.TransactionClient, name: string) {
    return (await this.repo.nameList(tx)).find((c) => sameName(c.name, name)) ?? null;
  }

  private matching(q: string | undefined) {
    return q ? this.matchingIds(q) : Promise.resolve(undefined);
  }

  /** The same company: its name spelled either way, or its number (client 29/11: «نفس اسم الشركة او نفس الرقم»). */
  async findSame(name: string, number: string | null, tx: Prisma.TransactionClient, exceptId?: string) {
    const byName = (await this.repo.nameList(tx)).find((c) => c.id !== exceptId && sameName(c.name, name));
    return byName ?? (number ? await this.repo.byNumber(number, tx, exceptId) : null);
  }

  /** «أضف» (Outbound): Telesales found it herself. Same name or number = already in the sheet. */
  async add(me: CurrentUser, input: NewCompany): Promise<AddedCompany> {
    if (!keepsCompaniesSheet(me.roles)) throw new ForbiddenException(KEEPERS_ONLY);
    await this.checkCategory(input.category);
    const company = await this.db.$transaction(async (tx) => {
      if (await this.findSame(input.name, input.number, tx)) throw new ConflictException("الشركة دي موجودة في الشيت");
      const day = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`) : null);
      // «Outbound» is a company Telesales found herself (her 15 a week); the Office Manager adding one isn't her KPI
      const c = await tx.company.create({ data: { ...input, contractStart: day(input.contractStart), contractEnd: day(input.contractEnd), contactedOn: day(input.contactedOn),
        outbound: !me.roles.includes("officemgr") || me.roles.includes("telesales"), createdById: me.id } });
      await this.audit.record({ module: "leads", entity: "Company", entityId: c.id, action: "create", userId: me.id, after: c }, tx);
      return c;
    });
    // «رقم الشركة بيتقارن بأرقام الليدز» (M-01 · the sheet's number): say so if a lead already has it
    const lead = await this.repo.leadWithPhone(input.number);
    return { id: company.id, name: company.name, category: company.category, leadCode: lead?.code ?? null };
  }

  /** «عدّل» a company in the sheet: its keepers only; name + number stay unique; audited with what changed. */
  async update(me: CurrentUser, id: string, input: CompanyUpdate): Promise<CompanyRow> {
    if (!keepsCompaniesSheet(me.roles)) throw new ForbiddenException(KEEPERS_ONLY);
    const c = await this.db.$transaction(async (tx) => {
      const before = await tx.company.findUnique({ where: { id } });
      if (!before) throw new NotFoundException("الشركة دي مش في الشيت");
      // a category switched off in the settings stays on the companies that have it: only a new choice must be active
      if (input.category !== before.category) await this.checkCategory(input.category);
      if (await this.findSame(input.name, input.number, tx, id)) throw new ConflictException("فيه شركة تانية في الشيت بنفس الاسم أو الرقم");
      const day = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`) : null);
      const after = await tx.company.update({ where: { id }, data: {
        ...input, contractStart: day(input.contractStart), contractEnd: day(input.contractEnd), contactedOn: day(input.contactedOn),
      } });
      await this.audit.record({ module: "leads", entity: "Company", entityId: id, action: "update", userId: me.id, before, after }, tx);
      return after;
    });
    return toRow(c);
  }

  async pending(me: CurrentUser): Promise<PendingCompany[]> {
    if (!keepsCompaniesSheet(me.roles)) throw new ForbiddenException(KEEPERS_ONLY);
    // client 15/12: nothing waits for Telesales any more — one left pending (made by an older API still running while
    // this one started) goes into the sheet as she opens it
    await this.sheetPendingRequests();
    const rows = await this.repo.pending();
    const names = new Map((await this.repo.userNames(rows.map((r) => r.byUserId))).map((p) => [p.userId, p.name]));
    return rows.map((r) => ({ id: r.id, name: r.name, category: r.category, lead: r.lead, by: names.get(r.byUserId) ?? "", at: r.createdAt.toISOString() }));
  }

  /** «أضف للشيت»: the company that came on a lead goes in under its category, and that lead points to it. */
  async addPending(me: CurrentUser, id: string, category: string): Promise<AddedCompany> {
    if (!keepsCompaniesSheet(me.roles)) throw new ForbiddenException(KEEPERS_ONLY);
    await this.checkCategory(category);
    return this.db.$transaction(async (tx) => {
      const req = await tx.companyRequest.findUnique({ where: { id }, select: { id: true, name: true, status: true, leadId: true } });
      if (!req) throw new NotFoundException("الطلب ده مش موجود");
      // claimed while still pending: two clicks (or two Telesales) at once can't both add the company
      if (req.status !== "pending" || (await tx.companyRequest.updateMany({ where: { id, status: "pending" }, data: { status: "added" } })).count === 0) {
        throw new ConflictException("الشركة دي اتضافت خلاص");
      }
      const same = await this.findSame(req.name, null, tx);
      const company = same ?? await tx.company.create({ data: { name: req.name, category, createdById: me.id, ...(await contactOf(tx, req.leadId)) } });
      // every request for the same name goes with it, and each of their leads points to the company — not only the first
      const sameRequests = (await this.repo.pendingRequestNames(tx)).filter((r) => sameName(r.name, req.name));
      await tx.companyRequest.updateMany({ where: { id: { in: [req.id, ...sameRequests.map((r) => r.id)] } }, data: { status: "added", companyId: company.id } });
      await tx.lead.updateMany({ where: { id: { in: [req.leadId, ...sameRequests.map((r) => r.leadId)] } }, data: { companyId: company.id } });
      await this.audit.record({ module: "leads", entity: "Company", entityId: company.id, action: same ? "link" : "create", userId: me.id, after: { name: company.name, category: same ? undefined : category, from: id } }, tx);
      return { id: company.id, name: company.name, category: same ? (await tx.company.findUniqueOrThrow({ where: { id: company.id } })).category : category, leadCode: null };
    });
  }

  /**
   * A lead was written with a company that isn't in the sheet (M-01 2.1, 6.1). Client 14/12: it goes into the
   * Companies sheet right away, whoever entered the lead — with the category picked on the lead, or «others» until
   * Telesales sets it in the sheet. No request waits for her any more. Called inside the lead's transaction.
   */
  async fromLead(tx: Prisma.TransactionClient, me: CurrentUser, lead: { id: string; code: string }, name: string, category: string | undefined) {
    if (category) await this.checkCategory(category);
    const kept = category ?? DEFAULT_CATEGORY;
    const c = await tx.company.create({ data: { name, category: kept, createdById: me.id, ...(await contactOf(tx, lead.id)) } });
    await this.audit.record({ module: "leads", entity: "Company", entityId: c.id, action: "create", userId: me.id, after: { name, category: kept, leadId: lead.id } }, tx);
    return { companyId: c.id, notify: false };
  }

  /**
   * Client 15/12 · the old leads: before 14/12 a company that wasn't in the sheet waited for Telesales as a request,
   * and many never got added. Every request still pending goes into the sheet now, as a new lead's company does:
   * the category suggested on it if still on the list, else «others»; the lead's contact; the lead points to it. A
   * company already in the sheet (spelled either way) is linked instead. Runs at start; with nothing pending it's a no-op.
   */
  async onApplicationBootstrap() {
    try {
      const { added, linked } = await this.sheetPendingRequests();
      if (added || linked) this.log.log(`old leads' companies: ${added} added to the sheet, ${linked} linked to one already there`);
    } catch (e) {
      this.log.error(`old leads' companies: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async sheetPendingRequests(): Promise<{ added: number; linked: number }> {
    const requests = await this.db.companyRequest.findMany({ where: { status: "pending" }, orderBy: { createdAt: "asc" },
      select: { id: true, name: true, leadId: true, byUserId: true, category: true } });
    if (!requests.length) return { added: 0, linked: 0 };
    const active = activeValues((await this.settings.all()).companyCategories);
    let added = 0, linked = 0;
    for (const r of requests) {
      await this.db.$transaction(async (tx) => {
        // claimed first: two API instances starting together can't add the same request twice
        if ((await tx.companyRequest.updateMany({ where: { id: r.id, status: "pending" }, data: { status: "added" } })).count === 0) return;
        const same = await this.findSame(r.name, null, tx);
        const category = r.category && active.includes(r.category) ? r.category : DEFAULT_CATEGORY;
        const company = same ?? await tx.company.create({ data: { name: r.name.trim(), category, createdById: r.byUserId, ...(await contactOf(tx, r.leadId)) } });
        await tx.companyRequest.update({ where: { id: r.id }, data: { companyId: company.id } });
        // only a lead still without a company: one changed since keeps its own
        await tx.lead.updateMany({ where: { id: r.leadId, companyId: null }, data: { companyId: company.id } });
        await this.audit.record({ module: "leads", entity: "Company", entityId: company.id, action: same ? "link" : "create", userId: r.byUserId,
          after: { name: company.name, category: same ? undefined : category, leadId: r.leadId, from: "old lead (client 15/12)" } }, tx);
        if (same) linked++; else added++;
      });
    }
    return { added, linked };
  }

  /**
   * The lead's company was changed: what it asked Telesales to add before is no longer its company, so adding it later
   * mustn't overwrite the lead's new one. Called by the leads module inside the lead's transaction.
   */
  async dropRequests(tx: Prisma.TransactionClient, leadId: string) {
    await tx.companyRequest.updateMany({ where: { leadId, status: "pending" }, data: { status: "dropped" } });
  }

  notifyNew(name: string, code: string) {
    return this.notifications.notify({ event: "lead.new_company", text: `شركة جديدة «${name}» اتضافت في ليد ${code} · محتاجة تتضاف لشيت الشركات`, link: "/companies" });
  }

  /** The active categories of the settings list (M-13), as the archive import matches them. */
  async categories(): Promise<string[]> {
    return activeValues((await this.settings.all()).companyCategories);
  }

  private async checkCategory(category: string) {
    // client 17/12: «Waiting to know» — the category isn't known yet (a broker may not say); not a settings value
    if (category === UNKNOWN_CATEGORY) return;
    if (!activeValues((await this.settings.all()).companyCategories).includes(category)) throw new BadRequestException("الكاتيجوري دي مش في القايمة");
  }
}

const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
function toRow(c: Prisma.CompanyGetPayload<object>): CompanyRow {
  return {
    id: c.id, name: c.name, category: c.category, number: c.number, contactName: c.contactName, contactTitle: c.contactTitle, email: c.email,
    currentLocation: c.currentLocation, currentSpace: c.currentSpace, contractStart: day(c.contractStart), contractEnd: day(c.contractEnd),
    averageRent: c.averageRent?.toFixed(2) ?? null, annualEscalation: c.annualEscalation?.toFixed(2) ?? null, feedback: c.feedback, outbound: c.outbound,
    date: (c.contactedOn ?? c.createdAt).toISOString().slice(0, 10),
  };
}

/** The report's window when asked for (1.21): today to today + N days, Cairo calendar days. */
const ending = (f: CompanyFilters) => (f.endingWithin ? contractEndingWindow(localDate(new Date()), f.endingWithin) : undefined);

/**
 * client 10/12: a company added from a lead carries the lead's contact into the sheet — the person (its name), the
 * first mobile and the email — instead of a row with the name and the category only.
 */
async function contactOf(tx: Prisma.TransactionClient, leadId: string) {
  const l = await tx.lead.findUnique({ where: { id: leadId }, select: { name: true, phones: true, email: true } });
  return l ? { contactName: l.name, number: l.phones[0] ?? null, email: l.email } : {};
}
