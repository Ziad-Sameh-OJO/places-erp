import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Prisma, PrismaClient } from "@places/db";
import {
  type CompanyAgentsInput, type CompanyAgentsView, type CampaignUnitOption, type CreatedUnit, type HotUnitOption, type OwnerUpdateInput, type Paged, type RecommendedUnit, type UnitDetail, UnitFilters, type UnitInput, type UnitOptions,
  type MissingUnitsToday, type RentDatesInput, type RentedInput, type UnitImportOptions, type UnitImportReviewRow, type UnitRow, type UnitSummary, type UnitTabCounts, type UnitOverview,
  type InventoryAgentInput, type InventoryAgentView, type DealNewUnit,
} from "@places/contracts";
import {
  FIELDS, UNIT_TYPES, allowedValue, seesWebsiteAds, carrySides, closedStatus, dayStart, findDuplicates, importDecision, mediaOnTime, fromDecimal, incomeFigures, isStale, keepsInventory, localDate, locationUrl, missingFields, recommendUnits, confirmsClose, rentAlertMonths, rentRented, marksSold, sideFor, seesMissingOf, spaceWindow, staleBefore, toDecimal, unitTotal,
  type ClientNeed, type NarrowingAnswers, type UnitType,
} from "@places/domain";
import { PRISMA } from "../../core/database/database.module";
import { AuditService } from "../../core/audit/audit.service";
import { NotificationsService } from "../../core/notifications/notifications.service";
import type { CurrentUser } from "../../core/auth/current-user.decorator";
import { needPart } from "../../core/authz/parts";
import { SettingsService } from "../settings/settings.service";
import { ClientsService } from "../clients/clients.service";
import { InventoryRepository, type ListFilters, type UnitRecord, type UnitRowRecord, type UnitScope } from "./inventory.repository";
import { UnitsService } from "./units.service";
import { RENT_CLEARED, rentDays, sideStatus } from "./rent-days";
import { IMPORT_TX, type ImportReport, type ParsedSheet } from "../../core/http/import";
import { EXPORT_LIMIT } from "../../core/http/excel";
import { UnitPhotosService } from "./unit-photos.service";
import { closeUnitFollowups } from "./unit-followups";

const NO_UNIT = "الوحدة مش موجودة";
/** How many open units a recommendation reads at most, and how many it shows (best first). */
const RECOMMEND_CANDIDATES = 2_000;
const RECOMMEND_SHOWN = 100;

/**
 * M-03 · the units: list (filters, tabs, tiles), one unit, add / edit / archive. Editing is for the people the role
 * matrix lets (Manar and Randa, Q18); every change is audited in its transaction, and an edit sends the PDF back to
 * Manar's confirm (Q19).
 */
@Injectable()
export class InventoryService {
  constructor(
    @Inject(PRISMA) private readonly db: PrismaClient,
    private readonly repo: InventoryRepository,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly settings: SettingsService,
    private readonly clients: ClientsService, // M-10 2.1: every unit linked to its owner's file (2.11)
    private readonly units: UnitsService,
    private readonly photos: UnitPhotosService,
  ) {}

  /** For a lead's Visit / Meeting (1.9) and its manual pick (14.11): open, confirmed units by code, project, building or space, in a space range. */
  forVisit(q?: string, space: { min?: number; max?: number } = {}) {
    return this.repo.forVisit(q, 30, space);
  }

  /** M-04 Broadcast · the Hot Inventory search, as the sheet shows each unit; fields hidden from `me` come back blank. */
  async forHot(me: CurrentUser, q?: string): Promise<HotUnitOption[]> {
    const rows = await this.repo.forHot(q, 30);
    const hidden = me.fields.hidden("inventory"), h = (k: string) => hidden.has(k);
    const links = h("photos") ? new Map<string, string>() : await this.photos.links(rows.flatMap((r) => r.photos.map((p) => p.fileId)));
    return rows.map((u) => ({
      id: u.id, code: u.code, type: u.type, project: u.project,
      area: h("area") ? "" : u.area, space: h("space") ? 0 : u.space, condition: h("condition") ? "" : u.condition, floor: h("floor") ? null : u.floor,
      pricePerSqm: h("pricePerSqm") || !u.pricePerSqm ? null : u.pricePerSqm.toFixed(2), totalPrice: h("totalPrice") || !u.totalPrice ? null : u.totalPrice.toFixed(2),
      divisible: h("divisible") ? false : u.divisible,
      photo: u.photos[0] ? links.get(u.photos[0].fileId) ?? null : null, photoCount: u._count.photos,
    }));
  }

  /**
   * M-03 3.2 · 7.1 (2.12): the units for a lead's client, best first (domain recommendUnits), and the projects the
   * suggestions come from before the questions narrow them (the «المشروع» question's choices).
   */
  async recommend(need: ClientNeed, answers: NarrowingAnswers, tolerancePct: number): Promise<{ items: RecommendedUnit[]; projects: string[] }> {
    if (!(UNIT_TYPES as readonly string[]).includes(need.type)) return { items: [], projects: [] };
    const window = need.space == null ? null : { ...spaceWindow(need.space, tolerancePct), need: need.space };
    const rows = await this.repo.forRecommendation(need.type as UnitType, need.condition, window, RECOMMEND_CANDIDATES);
    const units = rows.map((u) => ({
      ...u, pricePerSqm: u.pricePerSqm ? fromDecimal(u.pricePerSqm.toFixed(2)) : null,
      delivery: typeof (u.details as Record<string, unknown> | null)?.delivery === "string" ? (u.details as Record<string, string>).delivery! : null,
    }));
    const projects = [...new Set(recommendUnits(need, units, {}, tolerancePct).map((r) => r.unit.project))].sort((a, b) => a.localeCompare(b, "ar"));
    const items = recommendUnits(need, units, answers, tolerancePct).slice(0, RECOMMEND_SHOWN).map(({ unit: u, ...r }) => ({
      id: u.id, code: u.code, type: u.type, project: u.project, area: u.area, floor: u.floor, space: u.space, condition: u.condition,
      parking: u.parking, minSplit: u.minSplit, price: r.price == null ? null : toDecimal(r.price), monthly: need.type === "Rent",
      split: r.split, sameArea: r.sameArea, match: r.match,
    }));
    return { items, projects };
  }

  /**
   * The units of a client's list (2.13, M-01 6.1 · M-03 6.1), in the order picked: open units a salesperson may see
   * (confirmed by Manar, Q15). Null when one of them isn't (closed, a draft, archived or unknown).
   */
  async forClientList(ids: string[]): Promise<ClientListUnit[] | null> {
    const rows = new Map((await this.repo.forClientList(ids)).map((u) => [u.id, u]));
    if (ids.some((id) => !rows.has(id))) return null;
    return ids.map((id) => { const u = rows.get(id)!; return { ...u, totalPrice: u.totalPrice?.toFixed(2) ?? null, splitOf: null }; });
  }

  /** «سجّل صفقة» (M-02 2.1 step 1): open, confirmed units by code, project or space, with their agent (the Seller). */
  forDeal(q?: string) {
    return this.repo.forDeal(q, 30);
  }

  /** The unit a new deal names, if it is still open and confirmed; null otherwise. */
  openForDeal(id: string) {
    return this.repo.openForDeal(id);
  }

  /** M-03 6.2 · 7.1 (M-04 4.4): the new open units marketing hasn't pressed Done on yet — drafts too, newest first. */
  forMarketing() {
    return this.repo.forMarketing();
  }

  /** Marketing's Done on a new unit takes it off its board; Undo puts it back (M-04 7.1). Audited. */
  async marketingDone(me: CurrentUser, id: string, done: boolean): Promise<{ code: string }> {
    const u = await this.repo.unitById(id);
    if (!u || u.archivedAt) throw new NotFoundException(NO_UNIT);
    if (!!u.marketingDoneAt === done) throw new BadRequestException(done ? "الوحدة دي اتشالت من لوحة التسويق قبل كده" : "الوحدة دي لسه على لوحة التسويق");
    const at = done ? new Date() : null;
    await this.db.$transaction(async (tx) => {
      await tx.unit.update({ where: { id }, data: { marketingDoneAt: at } });
      await this.audit.record({ module: "marketing", entity: "Unit", entityId: id, action: done ? "marketing-done" : "marketing-undo", userId: me.id, before: { marketingDoneAt: u.marketingDoneAt }, after: { marketingDoneAt: at } }, tx);
    });
    return { code: u.code };
  }

  /**
   * 4.20 · «الوحدات المستهدفة (من شيت الانفنتوري)»: the available units plus the ones a campaign already has (`keep`).
   * The area and space follow the person's inventory field rules (M-09).
   */
  async forCampaigns(me: CurrentUser, keep: string[] = []): Promise<CampaignUnitOption[]> {
    const hidden = me.fields.hidden("inventory");
    return (await this.repo.forCampaigns(keep)).map((u) => ({ ...u, area: hidden.has("area") ? "" : u.area, space: hidden.has("space") ? 0 : u.space }));
  }

  /** For a task (M-04 4.2): open units, drafts included, by code, project or space. */
  forTasks(q?: string) {
    return this.repo.forTasks(q, 30);
  }

  /** The owners' numbers in the main inventory, for the Not Active comparison (M-03 1.1). */
  ownerPhones() {
    return this.repo.ownerPhones();
  }

  /** Codes for the units a Visit names (1.9), whatever their state now. */
  /** 14.8 · the units a lead's log names, archived ones too (the log keeps what happened). */
  journeyUnits(ids: string[]) {
    return this.repo.journeyUnits(ids);
  }

  codes(ids: string[]) {
    return ids.length ? this.repo.codes(ids) : Promise.resolve([]);
  }

  /**
   * client 10/12 · units as people know them, for a lead's Activity: «Mivida · 180 م²», not the sheet's code (the code
   * only when the unit has no project). Kept in the order asked.
   */
  async labels(ids: string[]): Promise<Map<string, string>> {
    const rows = ids.length ? await this.repo.named(ids) : [];
    return new Map(rows.map((u) => [u.id, [u.project.trim() || u.code, u.space ? `${u.space} م²` : ""].filter(Boolean).join(" · ")]));
  }

  /** The ids that are open units a salesperson may see (1.9). */
  async openForVisit(ids: string[]): Promise<Set<string>> {
    return new Set(ids.length ? (await this.repo.openForVisit(ids)).map((u) => u.id) : []);
  }

  private scope(me: CurrentUser, now = new Date()): UnitScope {
    return unitScope(me, now);
  }

  async list(me: CurrentUser, filters: UnitFilters): Promise<Paged<UnitRow>> {
    needSheetTab(me, filters);
    const s = this.scope(me), hidden = me.fields.hidden("inventory"), f = webAdFilter(shownFilters(filters, hidden), me);
    const [rows, total] = await this.repo.list(s, await withMissing(this.repo, s, f), f.tabId ? await this.repo.areaTabs() : []);
    const [agents, links] = await Promise.all([this.names(rows.map((r) => r.agentId)), this.photos.links(rows.flatMap((r) => r.photos.map((p) => p.fileId)))]);
    const items = rows.map((r) => this.row(r, s, agents, links, hidden));
    return { items: await this.withWebAds(me, rows, items), total, page: f.page, pageSize: f.pageSize };
  }

  /** 4.13 · marketing's «Website Ads» (Yes = when and who), on the rows marketing reads; nobody else gets the field. */
  private async withWebAds(me: CurrentUser, rows: UnitRowRecord[], items: UnitRow[]): Promise<UnitRow[]> {
    if (!seesWebsiteAds(me.roles)) return items;
    const by = new Map((await this.repo.namesByUser([...new Set(rows.flatMap((r) => (r.websiteAdById ? [r.websiteAdById] : [])))])).map((e) => [e.userId, e.name]));
    return items.map((u, i) => {
      const r = rows[i]!;
      return { ...u, websiteAd: r.websiteAdAt ? { at: r.websiteAdAt.toISOString(), by: r.websiteAdById ? { id: r.websiteAdById, name: by.get(r.websiteAdById) ?? "" } : null } : null };
    });
  }

  /**
   * 4.13 · the demo's unitWebAd: marketing marks a unit's ad as posted on the website (Yes) or takes it back (No).
   * Who and when are kept for the tooltip; every switch is audited in its transaction.
   */
  async setWebsiteAd(me: CurrentUser, id: string, posted: boolean): Promise<UnitDetail> {
    if (!seesWebsiteAds(me.roles)) throw new ForbiddenException("الـ Website Ads للتسويق بس");
    await this.db.$transaction(async (tx) => {
      const u = await this.repo.detail(this.scope(me), id, tx);
      if (!u) throw new NotFoundException(NO_UNIT);
      if (!!u.websiteAdAt === posted) return;
      const at = posted ? new Date() : null, by = posted ? me.id : null;
      await tx.unit.update({ where: { id }, data: { websiteAdAt: at, websiteAdById: by } });
      await this.audit.record({ module: "marketing", entity: "Unit", entityId: id, action: posted ? "website-ad" : "website-ad-undo", userId: me.id,
        before: { websiteAdAt: u.websiteAdAt, websiteAdById: u.websiteAdById }, after: { websiteAdAt: at, websiteAdById: by } }, tx);
    });
    return this.get(me, id);
  }

  /**
   * 2.28 · «تصدير الوحدات» (demo inventory.js, M-12 0.11): the sheet as filtered on the screen, every page, in the same
   * scope (sales: confirmed units only, Q15) and with the same hidden fields blank (M-09). Audited.
   */
  async exportRows(me: CurrentUser, filters: UnitFilters): Promise<UnitRow[]> {
    needSheetTab(me, filters); // the file is the sheet's tab as filtered on the screen
    const s = this.scope(me), hidden = me.fields.hidden("inventory"), f = { ...webAdFilter(shownFilters(filters, hidden), me), page: 1, pageSize: EXPORT_LIMIT };
    const [rows] = await this.repo.list(s, await withMissing(this.repo, s, f), f.tabId ? await this.repo.areaTabs() : []);
    const agents = await this.names(rows.map((r) => r.agentId));
    await this.audit.record({ module: "inventory", entity: "Unit", entityId: "export", action: "export", userId: me.id, after: { filters, rows: rows.length } });
    return rows.map((r) => this.row(r, s, agents, new Map(), hidden));
  }

  async summary(me: CurrentUser): Promise<UnitSummary> {
    const s = this.scope(me);
    const [[available, pdfDraft, stale, divisible], missing] = await Promise.all([this.repo.summary(s), missingUnits(this.repo, s)]);
    return { available, pdfDraft, stale, divisible, missing: missing.length };
  }

  /** client 14/12 · Manar's dashboard: a summary of the whole inventory (the tiles, the tabs and what waits for her). */
  async overview(me: CurrentUser): Promise<UnitOverview> {
    const now = new Date(), today = localDate(now), [y, m] = today.split("-").map(Number) as [number, number];
    const pad = (n: number) => String(n).padStart(2, "0");
    const since = { month: dayStart(`${y}-${pad(m)}-01`), quarter: dayStart(`${y}-${pad(m - ((m - 1) % 3))}-01`) };
    const rentBy = dayStart(new Date(Date.UTC(y, m - 1 + 3, Number(today.slice(8)))).toISOString().slice(0, 10)); // the next 3 months
    const [summary, tabs, o] = await Promise.all([this.summary(me), this.tabs(me, UnitFilters.parse({})), this.repo.overview(this.scope(me), since, rentBy)]);
    return {
      summary, tabs, added: { month: o.month, quarter: o.quarter },
      rentEnding: o.rentEnding.map((u) => ({ id: u.id, code: u.code, project: u.project, rentedUntil: u.rentedUntil!.toISOString().slice(0, 10) })), rentEndingCount: o.rentEndingCount,
      listRequests: o.listRequests, followups: o.followups, notActiveSheets: o.notActiveSheets,
      latest: o.latest.map((u) => ({ id: u.id, code: u.code, project: u.project, type: u.type, createdAt: u.createdAt.toISOString() })),
    };
  }

  /** client 2/12 «داشبورد التيم ليدر»: the units missing data that these salespeople brought (Unit.agentId), newest first. */
  async missingBy(me: CurrentUser, agentIds: readonly string[]) {
    return missingUnits(this.repo, this.scope(me), agentIds);
  }

  /**
   * 2.20 · «مهامي النهارده»: the units missing data, Manar's the Rent ones, Randa's the rest, the admin's all (demo
   * home.js). The first 5 get a line each; the rest one line that opens the sheet filtered.
   */
  async missingToday(me: CurrentUser): Promise<MissingUnitsToday> {
    const mine = (await missingUnits(this.repo, this.scope(me))).filter((u) => seesMissingOf(me.roles, u.type));
    return { units: mine.slice(0, 5).map(({ id, code, missing }) => ({ id, code, missing })), total: mine.length };
  }

  /**
   * The sheet's tab counts on «مخزون الوحدات»: a tab closed for the person (client 16/12, Nancy) counts 0, as its
   * button isn't there. The dashboard's overview reads `tabs` itself, untouched.
   */
  async sheetTabs(me: CurrentUser, filters: UnitFilters): Promise<UnitTabCounts> {
    const n = await this.tabs(me, filters);
    const open = (k: string) => me.parts.open("inventory", k);
    return {
      all: open("tabAll") ? n.all : 0, Rent: open("tabRent") ? n.Rent : 0, Resale: open("tabResale") ? n.Resale : 0, Income: open("tabIncome") ? n.Income : 0,
      Primary: open("tabPrimary") ? n.Primary : 0, rented: open("tabRented") ? n.rented : 0, sold: open("tabSold") ? n.sold : 0, closed: open("tabRented") && open("tabSold") ? n.closed : 0,
    };
  }

  async tabs(me: CurrentUser, filters: UnitFilters): Promise<UnitTabCounts> {
    const s = this.scope(me), f = webAdFilter(shownFilters(filters, me.fields.hidden("inventory")), me);
    const [all, ...rest] = await this.repo.tabCounts(s, await withMissing(this.repo, s, f), UNIT_TYPES, f.tabId ? await this.repo.areaTabs() : []);
    const sold = rest.pop()!, rented = rest.pop()!, closed = rest.pop()!;
    return { all, ...(Object.fromEntries(UNIT_TYPES.map((t, i) => [t, rest[i]!])) as Record<(typeof UNIT_TYPES)[number], number>), closed, rented, sold };
  }

  /**
   * Client 14/12 · Manar's outside agents: she adds one (name, optional number), renames it — every unit that names it
   * reads the new name — or removes it from the list (the units keep it). Audited. The employees stay HR's.
   */
  async outsideAgents(): Promise<InventoryAgentView[]> {
    return (await this.repo.outsideAgents()).map((a) => ({ id: a.id, name: a.name, phone: a.phone, units: a._count.units }));
  }

  async saveOutsideAgent(me: CurrentUser, id: string | null, input: InventoryAgentInput): Promise<InventoryAgentView[]> {
    if (await this.repo.outsideAgentNamed(input.name, id ?? undefined)) throw new ConflictException("فيه Agent بنفس الاسم");
    await this.db.$transaction(async (tx) => {
      const before = id ? await tx.inventoryAgent.findUnique({ where: { id } }) : null;
      if (id && (!before || before.archivedAt)) throw new NotFoundException("الـ Agent ده مش في القايمة");
      const a = await this.repo.saveOutsideAgent(tx, id, { name: input.name, phone: input.phone ?? null, ...(id ? {} : { createdById: me.id }) });
      await this.audit.record({ module: "inventory", entity: "InventoryAgent", entityId: a.id, action: id ? "update" : "create", userId: me.id,
        ...(before ? { before: { name: before.name, phone: before.phone } } : {}), after: { name: a.name, phone: a.phone } }, tx);
    });
    return this.outsideAgents();
  }

  async removeOutsideAgent(me: CurrentUser, id: string): Promise<InventoryAgentView[]> {
    await this.db.$transaction(async (tx) => {
      const a = await tx.inventoryAgent.findUnique({ where: { id } });
      if (!a || a.archivedAt) throw new NotFoundException("الـ Agent ده مش في القايمة");
      await this.repo.removeOutsideAgent(tx, id);
      await this.audit.record({ module: "inventory", entity: "InventoryAgent", entityId: id, action: "delete", userId: me.id, before: { name: a.name, phone: a.phone } }, tx);
    });
    return this.outsideAgents();
  }

  /** Client 14/12 · Manar's «Company» agents (employees and outside agents). */
  async companyAgents(): Promise<CompanyAgentsView> {
    const rows = await this.repo.companyAgents();
    return { employeeIds: rows.flatMap((r) => (r.employeeId ? [r.employeeId] : [])), outsideAgentIds: rows.flatMap((r) => (r.outsideAgentId ? [r.outsideAgentId] : [])) };
  }

  /** Manar saves the whole list; only people who can be an agent and agents on her list; audited with what changed. */
  async saveCompanyAgents(me: CurrentUser, input: CompanyAgentsInput): Promise<CompanyAgentsView> {
    const employeeIds = [...new Set(input.employeeIds)], outsideAgentIds = [...new Set(input.outsideAgentIds)];
    const [agents, outside, before] = await Promise.all([this.repo.agents(), this.repo.outsideAgents(), this.companyAgents()]);
    const people = new Set(agents.map((a) => a.id)), theirs = new Set(outside.map((a) => a.id));
    if (employeeIds.some((id) => !people.has(id)) || outsideAgentIds.some((id) => !theirs.has(id))) throw new BadRequestException("اختار من الـ Agents اللي في القايمة");
    await this.db.$transaction(async (tx) => {
      await this.repo.setCompanyAgents(tx, employeeIds, outsideAgentIds);
      const names = new Map([...agents, ...outside].map((a) => [a.id, a.name]));
      await this.audit.record({ module: "inventory", entity: "CompanyAgent", entityId: "company-agents", action: "update", userId: me.id,
        before: { names: [...before.employeeIds, ...before.outsideAgentIds].map((id) => names.get(id) ?? id) },
        after: { names: [...employeeIds, ...outsideAgentIds].map((id) => names.get(id) ?? id), summary: "الـ Agents اللي بيتسجّلوا Company" } }, tx);
    });
    return this.companyAgents();
  }

  /** A deal on this unit: is its agent «Company» (client 14/12)? */
  isCompanyAgent(u: { agentId: string | null; outsideAgentId: string | null }): Promise<boolean> {
    return this.repo.isCompanyAgent(u);
  }

  async options(): Promise<UnitOptions> {
    const [settings, agents, outside] = await Promise.all([this.settings.all(), this.repo.agents(), this.repo.outsideAgents()]);
    return { areas: settings.areas, conditions: settings.finishings, agents, paymentMethods: settings.paymentPlans,
      outsideAgents: outside.map((a) => ({ id: a.id, name: a.name, phone: a.phone, units: a._count.units })) };
  }

  async get(me: CurrentUser, id: string): Promise<UnitDetail> {
    const s = this.scope(me), hidden = me.fields.hidden("inventory");
    const u = await this.repo.detail(s, id);
    if (!u) throw new NotFoundException(NO_UNIT);
    const [agents, links] = await Promise.all([this.names([u.agentId]), this.photos.links(u.photos.map((p) => p.fileId))]);
    const by = u.createdById ? await this.repo.userName(u.createdById) : null;
    const locks = s.insider ? await this.units.locks(me, id) : []; // the deals on it are the inventory team's business
    const [row] = await this.withWebAds(me, [u], [this.row(u, s, agents, links, hidden)]);
    return {
      ...row!, splitNote: hidden.has("splitNote") ? null : u.splitNote, receivedAt: u.receivedAt?.toISOString() ?? null, enteredAt: u.enteredAt.toISOString(),
      createdBy: u.createdById && by ? { id: u.createdById, name: by.name } : null, updatedAt: u.updatedAt.toISOString(), locks,
      mediaUploadedAt: u.mediaUploadedAt?.toISOString() ?? null, mediaOnTime: u.mediaUploadedAt ? mediaOnTime(u.enteredAt, u.mediaUploadedAt) : null,
      pdfHidden: u.pdfHidden,
    };
  }

  /** M-03 2.1 · 3.2: the serial code and the total are the system's; marketing gets the Live Alert (M-03 7.1). */
  async create(me: CurrentUser, sheet: UnitInput): Promise<CreatedUnit> {
    const input = keepFixed(sheet, null, me.fields.fixed("inventory"));
    await this.check(input, null);
    const unit = await this.db.$transaction((tx) => this.insert(tx, me, input));
    await this.announce(unit);
    return { id: unit.id, code: unit.code };
  }

  /**
   * `create` inside the caller's transaction (Not Active «Done», M-03 7.1: the row's claim and its unit together). The
   * caller sends `announce` once it's committed (a rolled-back unit must not reach marketing's board).
   */
  async createIn(tx: Prisma.TransactionClient, me: CurrentUser, sheet: UnitInput) {
    const input = keepFixed(sheet, null, me.fields.fixed("inventory"));
    await this.check(input, null);
    return this.insert(tx, me, input);
  }

  /** To marketing's board of new units (M-04 4.4), not the unit: it isn't published until Manar confirms its PDF (Q15, 2.8). */
  announce(unit: { code: string; project: string }) {
    return this.notifications.notify({ event: "unit.new", text: `Live Alert: وحدة جديدة ${unit.code} (${unit.project}) اتضافت للانفنتوري`, link: "/marketing?tab=units" });
  }

  /**
   * 13.1 · 2.38 · units from the template, in one transaction. A repeat is told by the column(s) the uploader picked
   * (domain findDuplicates: all of them match a unit or an earlier row); each repeat is left out unless the reviewer
   * says «ادمج» (a repeat of a unit: its price, owner name and last update) or «ضيفها برضه». Rows the form would refuse
   * are skipped and reported. `save` false = the preview, nothing written. The import (with the picked columns) is
   * audited, and marketing gets one Live Alert with how many units came in (4.4).
   */
  async importUnits(me: CurrentUser, sheet: ParsedSheet<UnitInput>, opts: UnitImportOptions, save: boolean): Promise<ImportReport & { merged: number; review: UnitImportReviewRow[] }> {
    // M-09: a repeat told by a hidden column would say whose number / name it is (U-12's owner) — and «ادمج» would write it
    const hidden = me.fields.hidden("inventory");
    if (opts.dupBy.some((c) => hidden.has(c))) throw new BadRequestException("مينفعش تدوّر على التكرار بخانة مش ظاهرة لك");
    const errors = [...sheet.errors];
    const agents = new Map((await this.repo.agents()).map((a) => [a.name.trim().toLowerCase(), a.id]));
    // client 14/12: the sheet's agent may be one of Manar's outside agents, by name
    const outside = new Map((await this.repo.outsideAgents()).map((a) => [a.name.trim().toLowerCase(), a.id]));
    const valid: { line: number; input: UnitInput }[] = [];
    for (const { line, data } of sheet.rows) {
      const name = data.agentId?.trim().toLowerCase();
      const out = name && !agents.has(name) ? outside.get(name) : undefined;
      const input = keepFixed({ ...data, agentId: name ? (out ? undefined : agents.get(name) ?? "") : undefined, ...(out ? { outsideAgentId: out } : {}) }, null, me.fields.fixed("inventory")); // the sheet has the agent's name (may be empty, 2.21)
      if (input.agentId === "") { errors.push({ line, column: "الـ Agent", message: "الـ Agent ده مش موجود" }); continue; }
      try { await this.check(input, null); } catch (e) { errors.push({ line, column: "", message: (e as Error).message }); continue; }
      valid.push({ line, input });
    }
    const dups = findDuplicates(valid.map((v) => ({ line: v.line, ...v.input })), await this.repo.importKeys(), opts.dupBy);
    const review = valid.map(({ line, input }, i): UnitImportReviewRow => ({
      line, project: input.project, space: input.space, floor: input.floor ?? null, building: input.building ?? null,
      ownerName: hidden.has("ownerName") ? null : input.ownerName ?? null, dupOf: dups[i] ?? null,
    }));
    let added = 0, merged = 0;
    const run = async (tx: Prisma.TransactionClient) => {
      for (const [i, { line, input }] of valid.entries()) {
        const dup = dups[i] ?? null, decision = importDecision(dup, opts.decisions[String(line)]);
        if (decision === "add") { if (save) await this.insert(tx, me, input); added++; }
        if (decision === "merge" && dup && "unit" in dup) { if (save) await this.mergeImported(tx, me, dup.unit, input); merged++; }
      }
      if (save) {
        await this.audit.record({ module: "inventory", entity: "UnitImport", entityId: me.id, action: "import", userId: me.id,
          after: { dupBy: opts.dupBy, rows: sheet.total, added, merged, duplicates: dups.filter(Boolean).length, decisions: opts.decisions } }, tx);
      }
    };
    if (save) await this.db.$transaction(run, IMPORT_TX);
    else await run(this.db);
    if (save && added) await this.notifications.notify({ event: "unit.new", text: `Live Alert: ${added} وحدة جديدة اتضافت للانفنتوري من استيراد Excel`, link: "/marketing?tab=units" });
    return { added, merged, duplicates: dups.filter(Boolean).length, errors, review };
  }

  /** «ادمج (حدّث القديم)» (demo importApprove): the row's price and owner name go on the unit it repeats, updated today; audited, the PDF waits again (Q19). */
  private async mergeImported(tx: Prisma.TransactionClient, me: CurrentUser, code: string, input: UnitInput) {
    const u = await tx.unit.findUniqueOrThrow({ where: { code }, select: { id: true, space: true, pricePerSqm: true, ownerName: true, lastOwnerUpdateAt: true } });
    const price = input.pricePerSqm ? fromDecimal(input.pricePerSqm) : null;
    const data = {
      ...(price !== null ? { pricePerSqm: toDecimal(price), totalPrice: u.space ? toDecimal(unitTotal(price, u.space)) : null } : {}),
      // M-09: the owner's name is entered on a NEW unit even when it's read only (2.36); a merge edits an old one
      ...(input.ownerName && !me.fields.fixed("inventory").has("ownerName") ? { ownerName: input.ownerName } : {}),
      lastOwnerUpdateAt: dayStart(localDate(new Date())), pdfStatus: "draft",
    };
    await tx.unit.update({ where: { id: u.id }, data });
    await this.audit.record({ module: "inventory", entity: "Unit", entityId: u.id, action: "update", userId: me.id,
      before: { pricePerSqm: u.pricePerSqm?.toFixed(2) ?? null, ownerName: u.ownerName, lastOwnerUpdateAt: u.lastOwnerUpdateAt }, after: { ...data, merged: "import" } }, tx);
    await this.closeFollowups(tx, me, u.id, new Date()); // its Last update is today now (2.17)
  }

  /** The serial code, the owner's file and the audit, in the caller's transaction. */
  private async insert(tx: Prisma.TransactionClient, me: CurrentUser, input: UnitInput) {
    const [{ n }] = (await this.repo.nextCode(tx)) as [{ n: bigint }];
    // the owner comes with their first unit, or the unit joins the file their number is on (M-10 2.1, 2.11)
    const ownerId = input.ownerPhone ? await this.clients.joinAsOwner(tx, me.id, { name: input.ownerName ?? null, phone: input.ownerPhone }) : null;
    const u = await tx.unit.create({ data: { code: `P-${n}`, ...toData(input), alsoStatus: input.alsoType ? "available" : null, ownerId, createdById: me.id, ...(input.receivedAt ? { receivedAt: new Date(input.receivedAt) } : {}) } });
    await this.audit.record({ module: "inventory", entity: "Unit", entityId: u.id, action: "create", userId: me.id, after: u }, tx);
    return u;
  }

  /**
   * Nancy 14/12 · a deal closed on a unit that isn't in the inventory: it goes in now with what the salesperson wrote,
   * its PDF a draft, for Manar to complete. Inside the deal's transaction; the deal's own permission covers it.
   */
  async fromDeal(tx: Prisma.TransactionClient, me: CurrentUser, n: DealNewUnit, type: UnitType) {
    const [{ n: seq }] = (await this.repo.nextCode(tx)) as [{ n: bigint }];
    const ownerId = n.ownerPhone ? await this.clients.joinAsOwner(tx, me.id, { name: n.ownerName ?? null, phone: n.ownerPhone }) : null;
    const u = await tx.unit.create({
      data: { code: `P-${seq}`, type, project: n.project, space: n.space, area: n.area ?? "", condition: n.condition ?? "", floor: n.floor || null,
        ownerName: n.ownerName || null, ownerPhone: n.ownerPhone || null, ownerId, comment: n.comment ? `من صفقة: ${n.comment}` : "اتضافت من صفقة · كمّلي بياناتها",
        agentId: null, createdById: me.id },
      select: { id: true, code: true, project: true, space: true, type: true, agentId: true },
    });
    await this.audit.record({ module: "inventory", entity: "Unit", entityId: u.id, action: "create", userId: me.id, after: { ...n, type, code: u.code, from: "deal" } }, tx);
    return u;
  }

  /** Manar hears of a unit a deal added, to complete it. */
  notifyFromDeal(code: string, project: string, by: string) {
    return this.notifications.notify({ event: "unit.new", text: `${by} سجّل صفقة على وحدة مش في الانفنتوري: ${project} (${code}) · اتضافت ومحتاجة تكمّلي بياناتها`, link: "/inventory" });
  }

  /** The whole sheet is sent back; only what changed is audited (prices too, 2.2), and the PDF waits for Manar again (Q19). */
  async update(me: CurrentUser, id: string, sheet: UnitInput): Promise<UnitDetail> {
    const s = this.scope(me);
    // read, check and write under the unit's row lock: a Done Deal locked or confirmed meanwhile is seen, not overwritten (Q17)
    await this.db.$transaction(async (tx) => {
      await this.repo.lockRow(id, tx);
      const before = await this.repo.detail(s, id, tx);
      if (!before) throw new NotFoundException(NO_UNIT);
      // M-09 field permissions: what the person may not change keeps its value (the form sends the whole sheet)
      const input = keepFixed(sheet, before, me.fields.fixed("inventory"));
      await this.check(input, before);
      const blocked = await this.units.editBlocked(id, { type: input.type, alsoType: input.alsoType ?? null }, tx);
      if (blocked) throw new BadRequestException(blocked);
      // Q17: each type keeps its own state (rented / sold) through the edit
      const data = { ...toData(input), ...carrySides(before, { type: input.type, alsoType: input.alsoType ?? null }) };
      // «Last update» is a day: the same Cairo day (or none sent) keeps the stored time, so an unchanged save changes nothing
      if (!input.lastOwnerUpdateAt || input.lastOwnerUpdateAt === localDate(before.lastOwnerUpdateAt)) data.lastOwnerUpdateAt = before.lastOwnerUpdateAt;
      const changed = diff(before, data);
      const receivedAt = input.receivedAt ? new Date(input.receivedAt) : undefined;
      if (receivedAt && before.receivedAt?.getTime() !== receivedAt.getTime()) changed.receivedAt = [before.receivedAt, receivedAt];
      if (!Object.keys(changed).length) return;
      // only what changed is written (a status the edit didn't touch stays whatever it is)
      const write = Object.fromEntries(Object.keys(changed).filter((k) => k in data).map((k) => [k, data[k as keyof UnitData]])) as Partial<UnitData>;
      // a new owner number moves the unit to that number's file (made if new); a removed number unlinks it (2.11)
      const owner = "ownerPhone" in changed
        ? { ownerId: data.ownerPhone ? await this.clients.joinAsOwner(tx, me.id, { name: data.ownerName, phone: data.ownerPhone }) : null }
        : {};
      // client 29/11: an edit that leaves no rented Rent side drops its «مؤجرة لحد» and alarm
      const rentGone = before.rentedUntil && !rentRented({ type: input.type, alsoType: input.alsoType ?? null, status: data.status, alsoStatus: data.alsoStatus }) ? RENT_CLEARED : {};
      await tx.unit.update({ where: { id }, data: { ...write, ...owner, ...rentGone, ...(receivedAt ? { receivedAt } : {}), pdfStatus: "draft" } });
      await this.audit.record({
        module: "inventory", entity: "Unit", entityId: id, action: "update", userId: me.id,
        before: Object.fromEntries(Object.entries(changed).map(([k, [b]]) => [k, b])),
        after: Object.fromEntries(Object.entries(changed).map(([k, [, a]]) => [k, a])),
      }, tx);
      // a Last update typed in the form is the owner update too: its follow-up is done, or the next one never comes (2.17)
      if ("lastOwnerUpdateAt" in changed && !isStale(data.lastOwnerUpdateAt, new Date())) await this.closeFollowups(tx, me, id, new Date());
    });
    return this.get(me, id);
  }

  /**
   * 2.29 · the demo's unitUpdate (M-03 2.4): the owner was spoken to today. The unit's last update becomes now (so it
   * leaves «محتاجة ابديت»), its open «متابعة مع المالك» tasks are done, and the contact goes on the owner's file
   * (M-10 2.4) — all in one transaction, audited. Only this unit: the owner's file has its own «ابديت مع المالك» for all.
   */
  async ownerUpdate(me: CurrentUser, id: string, input: OwnerUpdateInput): Promise<UnitDetail> {
    if (me.fields.fixed("inventory").has("lastOwnerUpdateAt")) throw new ForbiddenException("الـ Last update مقفول على دورك");
    const now = new Date();
    await this.db.$transaction(async (tx) => {
      const u = await this.repo.detail(this.scope(me), id, tx);
      if (!u) throw new NotFoundException(NO_UNIT);
      await tx.unit.update({ where: { id }, data: { lastOwnerUpdateAt: now } });
      await this.audit.record({ module: "inventory", entity: "Unit", entityId: id, action: "owner-update", userId: me.id, before: { lastOwnerUpdateAt: u.lastOwnerUpdateAt }, after: { lastOwnerUpdateAt: now, comment: input.comment ?? null } }, tx);
      await this.closeFollowups(tx, me, id, now);
      if (u.ownerId && !me.fields.fixed("clients").has("timeline")) {
        await this.clients.logOwnerUpdate(tx, me.id, u.ownerId, `${u.code} · ${u.project}${input.comment ? ` · ${input.comment}` : ""}`);
      }
    });
    return this.get(me, id);
  }

  /**
   * Client 29/11 · «اتأجرت»: Manar learned from the owner that the unit was rented outside us. Its Rent side is rented
   * until the day she writes, with the alarm before it; it counts as an owner update. Refused while a Done Deal is on
   * the Rent side (that one closes it through Manar's confirm).
   */
  async markRented(me: CurrentUser, id: string, input: RentedInput): Promise<UnitDetail> {
    this.rentKeeper(me);
    const now = new Date();
    await this.db.$transaction(async (tx) => {
      const u = await this.rentSide(me, id, tx);
      if (u.rented) throw new BadRequestException(`الـ Rent في ${u.code} متأجر قبل كده`);
      if ((await this.repo.locks(id, tx)).some((l) => l.type === "Rent")) throw new BadRequestException(`${u.code} عليها Done Deal Rent · بتتقفل من تأكيد القفل`);
      const rent = rentDays(input);
      await tx.unit.update({ where: { id }, data: { ...sideStatus(u.side, "rented"), ...rent, lastOwnerUpdateAt: now } });
      await this.audit.record({ module: "inventory", entity: "Unit", entityId: id, action: "rented-outside", userId: me.id,
        before: { [u.side === "type" ? "status" : "alsoStatus"]: "available", lastOwnerUpdateAt: u.lastOwnerUpdateAt },
        after: { [u.side === "type" ? "status" : "alsoStatus"]: "rented", ...rent, lastOwnerUpdateAt: now, comment: input.comment ?? null } }, tx);
      await this.closeFollowups(tx, me, id, now);
    });
    return this.get(me, id);
  }

  /** Client 29/11 · Manar changes «مؤجرة لحد» or the alarm day of a rented Rent unit; a new alarm day is sent again. */
  async setRentDates(me: CurrentUser, id: string, input: RentDatesInput): Promise<UnitDetail> {
    this.rentKeeper(me);
    await this.db.$transaction(async (tx) => {
      const u = await this.rentSide(me, id, tx);
      if (!u.rented) throw new BadRequestException(`الـ Rent في ${u.code} مش متأجر`);
      const rent = rentDays(input);
      const sameAlert = u.rentAlertOn?.getTime() === rent.rentAlertOn.getTime();
      if (sameAlert && u.rentedUntil?.getTime() === rent.rentedUntil.getTime()) return;
      // the alarm day didn't move: one already sent stays sent
      await tx.unit.update({ where: { id }, data: sameAlert ? { rentedUntil: rent.rentedUntil } : rent });
      await this.audit.record({ module: "inventory", entity: "Unit", entityId: id, action: "rent-dates", userId: me.id,
        before: { rentedUntil: u.rentedUntil, rentAlertOn: u.rentAlertOn }, after: { rentedUntil: rent.rentedUntil, rentAlertOn: rent.rentAlertOn } }, tx);
    });
    return this.get(me, id);
  }

  /**
   * Client 29/11 · «اتفضت»: a Rent side Manar marked rented herself is available again. A Done Deal's rent reopens
   * only when the deal or its contract ends (6.4), so this is refused while one is on it.
   */
  async markFree(me: CurrentUser, id: string): Promise<UnitDetail> {
    this.rentKeeper(me);
    await this.db.$transaction(async (tx) => {
      const u = await this.rentSide(me, id, tx);
      if (!u.rented) throw new BadRequestException(`الـ Rent في ${u.code} مش متأجر`);
      const deal = (await this.repo.locks(id, tx)).find((l) => l.type === "Rent");
      if (deal) throw new BadRequestException(`الـ Rent في ${u.code} مقفول بالـ Done Deal ${deal.deal.code} · بيتفتح لما الصفقة أو العقد يخلص`);
      await tx.unit.update({ where: { id }, data: { ...sideStatus(u.side, "available"), ...RENT_CLEARED } });
      await this.audit.record({ module: "inventory", entity: "Unit", entityId: id, action: "rent-free", userId: me.id,
        before: { [u.side === "type" ? "status" : "alsoStatus"]: "rented", rentedUntil: u.rentedUntil, rentAlertOn: u.rentAlertOn }, after: { [u.side === "type" ? "status" : "alsoStatus"]: "available" } }, tx);
    });
    return this.get(me, id);
  }

  /**
   * client 14/12 «اوديه سولد لو كان ريسيل»: a Resale unit sold outside us goes to «Rented / Sold» from the sheet, by
   * Manar, or whoever confirms a Resale close (Randa; the Super Admin), as «اتأجرت» does for a Rent. Audited.
   */
  async markSold(me: CurrentUser, id: string, sold: boolean): Promise<UnitDetail> {
    if (!marksSold(me.roles)) throw new ForbiddenException("البيع بتاع منار");
    const now = new Date();
    await this.db.$transaction(async (tx) => {
      await this.repo.lockRow(id, tx);
      const u = await this.repo.detail(this.scope(me), id, tx);
      if (!u || u.archivedAt) throw new NotFoundException(NO_UNIT);
      const side = sideFor(u, "Resale");
      if (!side) throw new BadRequestException(`${u.code} مش Resale`);
      const was = side === "type" ? u.status : u.alsoStatus;
      if (sold && was === "sold") throw new BadRequestException(`${u.code} اتباعت قبل كده`);
      if (!sold && was !== "sold") throw new BadRequestException(`${u.code} مش متباعة`);
      const deal = (await this.repo.locks(id, tx)).find((l) => l.type === "Resale");
      if (deal) throw new BadRequestException(`${u.code} عليها Done Deal Resale · بتتقفل من تأكيد القفل`);
      await tx.unit.update({ where: { id }, data: { ...sideStatus(side, sold ? "sold" : "available"), ...(sold ? { lastOwnerUpdateAt: now } : {}) } });
      await this.audit.record({ module: "inventory", entity: "Unit", entityId: id, action: sold ? "sold-outside" : "sold-undone", userId: me.id,
        before: { [side === "type" ? "status" : "alsoStatus"]: was }, after: { [side === "type" ? "status" : "alsoStatus"]: sold ? "sold" : "available" } }, tx);
      if (sold) await this.closeFollowups(tx, me, id, now);
    });
    return this.get(me, id);
  }

  /** Client 29/11: the rent dates are whoever confirms a Rent close (Manar; the Super Admin can stand in, Q16). */
  private rentKeeper(me: CurrentUser) {
    if (!confirmsClose(me.roles, "Rent")) throw new ForbiddenException("الإيجار بتاع منار");
    if (me.fields.fixed("inventory").has("rentedUntil")) throw new ForbiddenException("«مؤجرة لحد» مقفولة على دورك");
  }

  /** The unit's Rent side under its row lock, or why there is none. */
  private async rentSide(me: CurrentUser, id: string, tx: Prisma.TransactionClient) {
    await this.repo.lockRow(id, tx);
    const u = await this.repo.detail(this.scope(me), id, tx);
    if (!u || u.archivedAt) throw new NotFoundException(NO_UNIT);
    const side = sideFor(u, "Rent");
    if (!side) throw new BadRequestException(`${u.code} مش Rent`);
    return { ...u, side, rented: rentRented(u) };
  }

  /** The unit's open «متابعة مع المالك» tasks are done: the inventory's own (the stale-units job makes them; the tasks module imports this one). Audited. */
  private closeFollowups(tx: Prisma.TransactionClient, me: CurrentUser, unitId: string, now: Date) {
    return closeUnitFollowups(tx, this.audit, me.id, [unitId], now);
  }

  /**
   * 2.34 · the demo's unitLoc: the unit's Google Maps link changes from its page (the place moved, or the link was
   * wrong). The old and new link go in the Audit Log; like any edit the PDF waits for Manar's confirm again (Q19), and
   * the unit's Last update is today. The same link → nothing changes.
   */
  async setLocation(me: CurrentUser, id: string, location: string): Promise<UnitDetail> {
    if (me.fields.fixed("inventory").has("location")) throw new ForbiddenException("الـ Location مقفول على دورك");
    await this.db.$transaction(async (tx) => {
      const u = await this.repo.detail(this.scope(me), id, tx);
      if (!u) throw new NotFoundException(NO_UNIT);
      if (locationUrl(u.location) === locationUrl(location)) return;
      const now = new Date();
      await tx.unit.update({ where: { id }, data: { location, pdfStatus: "draft", lastOwnerUpdateAt: now } });
      await this.audit.record({ module: "inventory", entity: "Unit", entityId: id, action: "location", userId: me.id,
        before: { location: u.location, pdfStatus: u.pdfStatus, lastOwnerUpdateAt: u.lastOwnerUpdateAt }, after: { location, pdfStatus: "draft", lastOwnerUpdateAt: now } }, tx);
      await this.closeFollowups(tx, me, id, now); // its Last update is today now
    });
    return this.get(me, id);
  }

  /**
   * Archived, never deleted: deals and visits still point at it. Not while a Done Deal is on it (Q16 · Q17): an archived
   * unit can't be confirmed closed, and its Rented / Sold line would leave the sheet; the deal is released first. Under
   * the row lock, so a lock asked for meanwhile is seen.
   */
  async archive(me: CurrentUser, id: string) {
    await this.db.$transaction(async (tx) => {
      await this.repo.lockRow(id, tx);
      const u = await this.repo.detail(this.scope(me), id, tx);
      if (!u) throw new NotFoundException(NO_UNIT);
      const held = (await this.repo.locks(id, tx))[0];
      if (held) throw new ConflictException(`${u.code} عليها Done Deal ${held.deal.code} · مينفعش تتأرشف`);
      await tx.unit.update({ where: { id }, data: { archivedAt: new Date() } });
      await this.audit.record({ module: "inventory", entity: "Unit", entityId: id, action: "archive", userId: me.id, before: { code: u.code } }, tx);
    });
  }

  /**
   * A new agent must be someone still working here — the one who brought the unit stays on it after leaving (it's
   * history, and their KPI). Area, finishing and payment method come from the settings' lists. «Last update» is a
   * day that happened.
   */
  private async check(input: UnitInput, before: UnitRecord | null) {
    if (input.agentId && before?.agentId !== input.agentId && !(await this.repo.agents([input.agentId])).length) throw new BadRequestException("الـ Agent ده مش موجود");
    // client 14/12: a new outside agent must be on Manar's list; a unit keeps one she removed since
    if (input.outsideAgentId && before?.outsideAgentId !== input.outsideAgentId) {
      const a = await this.repo.outsideAgent(input.outsideAgentId);
      if (!a || a.archivedAt) throw new BadRequestException("الـ Agent ده مش في القايمة");
    }
    if (input.lastOwnerUpdateAt && input.lastOwnerUpdateAt > localDate(new Date())) throw new BadRequestException("الـ Last update مايبقاش في المستقبل");
    if (input.areaTabId && !(await this.repo.areaTabs()).some((t) => t.id === input.areaTabId)) throw new BadRequestException("تاب المساحة ده اتشال · اختار تاب تاني");
    if (input.rentedTabId && !(await this.repo.rentedTabs()).some((t) => t.id === input.rentedTabId)) throw new BadRequestException("تاب الـ Rented ده اتشال · اختار تاب تاني");
    // the lists (12.7): a new value must be an active one; a unit keeps the value it has even if it was switched off since
    const lists = await this.settings.all();
    if (input.area && !allowedValue(lists.areas, input.area, before?.area)) throw new BadRequestException("اختار Area من القايمة");
    if (input.condition && !allowedValue(lists.finishings, input.condition, before?.condition)) throw new BadRequestException("اختار التشطيب من القايمة");
    const pay = "paymentMethod" in input ? input.paymentMethod : undefined;
    if (pay && !allowedValue(lists.paymentPlans, pay, before?.paymentMethod)) throw new BadRequestException("اختار طريقة الدفع من القايمة");
  }

  private async names(ids: (string | null)[]) {
    const known = [...new Set(ids.filter((x): x is string => !!x))];
    return new Map((known.length ? await this.repo.employeeNames(known) : []).map((e) => [e.id, e.name]));
  }

  private row(u: UnitRowRecord, s: UnitScope, agents: Map<string, string>, links: Map<string, string>, hidden: ReadonlySet<string>): UnitRow {
    return hideFields(this.fullRow(u, s, agents, links, hidden), hidden);
  }

  private fullRow(u: UnitRowRecord, s: UnitScope, agents: Map<string, string>, links: Map<string, string>, hidden: ReadonlySet<string>): UnitRow {
    const money = (d: Prisma.Decimal | null) => (d ? d.toFixed(2) : null);
    const income = u.type === "Income" && u.pricePerSqm && u.leasePerSqm && u.space > 0
      ? incomeFigures({ salePerSqm: fromDecimal(u.pricePerSqm.toFixed(2)), leasePerSqm: fromDecimal(u.leasePerSqm.toFixed(2)), area: u.space })
      : null;
    return {
      id: u.id, code: u.code, type: u.type, alsoType: u.alsoType, status: u.status, alsoStatus: u.alsoStatus,
      project: u.project, area: u.area, space: u.space, condition: u.condition, floor: u.floor, building: u.building, parking: u.parking,
      ownerName: s.insider || s.ownerData ? u.ownerName : null, ownerPhone: s.insider || s.ownerData ? u.ownerPhone : null, // client 29/11: or Manar opened it to them
      pricePerSqm: money(u.pricePerSqm), totalPrice: money(u.totalPrice), leasePerSqm: money(u.leasePerSqm),
      maintenance: u.maintenance, commission: u.commission, paymentMethod: u.paymentMethod, layout: u._count.layouts > 0, layoutCount: u._count.layouts, comment: u.comment,
      divisible: u.divisible, minSplit: u.minSplit, location: u.location, areaTabId: u.areaTabId, rentedTabId: u.rentedTabId,
      // an employee, or an outside agent from Manar's list (client 14/12)
      agent: u.agentId ? { id: u.agentId, name: agents.get(u.agentId) ?? "" } : u.outsideAgent ? { id: u.outsideAgent.id, name: u.outsideAgent.name, outside: true } : null,
      rentedUntil: u.rentedUntil ? isoDay(u.rentedUntil) : null, rentAlertOn: u.rentAlertOn ? isoDay(u.rentAlertOn) : null,
      alertMonthsBefore: u.rentedUntil && u.rentAlertOn ? rentAlertMonths(isoDay(u.rentedUntil), isoDay(u.rentAlertOn)) : null,
      lastOwnerUpdateAt: u.lastOwnerUpdateAt.toISOString(), stale: isStale(u.lastOwnerUpdateAt, new Date()),
      pdfStatus: u.pdfStatus === "confirmed" ? "confirmed" : "draft", createdAt: u.createdAt.toISOString(),
      details: (u.details ?? {}) as UnitRow["details"],
      income: income ? { monthlyRent: toDecimal(income.monthlyRent), annualRent: toDecimal(income.annualRent), yieldPct: income.yieldPct } : null,
      photo: u.photos[0] ? links.get(u.photos[0].fileId) ?? null : null, photoCount: u._count.photos, agreement: !!u.agreementFileId,
      closings: u.locks.map((l) => ({ type: l.type, status: closedStatus(l.type), at: (l.lockedAt ?? u.createdAt).toISOString(), dealCode: s.insider ? l.deal.code : null })),
      missing: missingFields({ ...u, photoCount: u._count.photos }, hidden),
    };
  }
}

/**
 * M-09 field permissions: a hidden field's value never leaves the API: blank in the row (its kind kept, so the screens
 * and documents show «—»), gone from `details`. The screens leave its column, row and input out (they read the same rules).
 */
function hideFields(r: UnitRow, hidden: ReadonlySet<string>): UnitRow {
  if (!hidden.size) return r;
  const h = (k: string) => hidden.has(k);
  return {
    ...r,
    area: h("area") ? "" : r.area, space: h("space") ? 0 : r.space, areaTabId: h("areaTabId") ? null : r.areaTabId, rentedTabId: h("area") ? null : r.rentedTabId, condition: h("condition") ? "" : r.condition,
    floor: h("floor") ? null : r.floor, building: h("building") ? null : r.building, parking: h("parking") ? 0 : r.parking,
    ownerName: h("ownerName") ? null : r.ownerName, ownerPhone: h("ownerPhone") ? null : r.ownerPhone,
    pricePerSqm: h("pricePerSqm") ? null : r.pricePerSqm, totalPrice: h("totalPrice") ? null : r.totalPrice, leasePerSqm: h("leasePerSqm") ? null : r.leasePerSqm,
    income: h("income") || !r.income ? null : h("yield") ? { ...r.income, yieldPct: null } : r.income,
    maintenance: h("maintenance") ? null : r.maintenance, commission: h("commission") ? null : r.commission, paymentMethod: h("paymentMethod") ? null : r.paymentMethod,
    layout: h("layout") ? false : r.layout, layoutCount: h("layout") ? 0 : r.layoutCount, comment: h("comment") ? null : r.comment, location: h("location") ? null : r.location, agreement: h("agreement") ? false : r.agreement,
    divisible: h("divisible") ? false : r.divisible, minSplit: h("minSplit") ? null : r.minSplit, agent: h("agent") ? null : r.agent,
    rentedUntil: h("rentedUntil") ? null : r.rentedUntil, rentAlertOn: h("rentedUntil") ? null : r.rentAlertOn, alertMonthsBefore: h("rentedUntil") ? null : r.alertMonthsBefore,
    lastOwnerUpdateAt: h("lastOwnerUpdateAt") ? "" : r.lastOwnerUpdateAt, stale: h("stale") ? false : r.stale,
    details: Object.fromEntries(Object.entries(r.details).filter(([k]) => !h(k))),
  };
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Who reads the sheet: the list, its tiles and every tab count share it, so a count never searches what the list
 * hides (M-09: an owner name / number hidden from the person; client 29/11: or not opened to them by Manar).
 */
export function unitScope(me: CurrentUser, now = new Date()): UnitScope {
  const hidden = me.fields.hidden("inventory");
  return { insider: keepsInventory(me.grants), ownerData: me.ownerData, staleBefore: staleBefore(now), hidden, owners: { name: !hidden.has("ownerName"), phone: !hidden.has("ownerPhone") } };
}

/** 4.13: the «Website Ads» filter is marketing's; anyone else's is dropped (a match would tell them the field). */
export const webAdFilter = (f: UnitFilters, me: CurrentUser): UnitFilters => (seesWebsiteAds(me.roles) ? f : { ...f, websiteAd: undefined });

/** Filtering by a hidden field would tell its value: such a filter is dropped. */
export function shownFilters(f: UnitFilters, hidden: ReadonlySet<string>): UnitFilters {
  if (!hidden.size) return f;
  const drop = (on: boolean, ...keys: (keyof UnitFilters)[]) => (on ? Object.fromEntries(keys.map((k) => [k, undefined])) : {});
  return {
    ...f, ...drop(hidden.has("area"), "area"), ...drop(hidden.has("condition"), "condition"), ...drop(hidden.has("agent"), "agentId"),
    ...drop(hidden.has("space"), "minSpace", "maxSpace", "tabId"), ...drop(hidden.has("totalPrice"), "minPrice", "maxPrice"),
    ...drop(hidden.has("lastOwnerUpdateAt"), "stale"), ...drop(hidden.has("divisible"), "divisible"),
    // sorting by a hidden field would tell its value too (0.15)
    ...drop(!!f.sort && hidden.has(f.sort === "total" ? "totalPrice" : f.sort === "lastUpdate" ? "lastOwnerUpdateAt" : f.sort), "sort"),
  };
}

/** A field the person may not set: its value as stored (an edit), or empty (a new unit). Keys a type doesn't have are ignored by toData. */
const EMPTY: Record<string, unknown> = { area: "", space: 0, condition: "", parking: 0, divisible: false };
const INPUT_KEYS = ["area", "space", "areaTabId", "rentedTabId", "condition", "floor", "building", "parking", "agentId", "outsideAgentId", "maintenance", "commission", "location", "comment",
  "lastOwnerUpdateAt", "divisible", "minSplit", "splitNote", "ownerName", "ownerPhone", "pricePerSqm", "leasePerSqm", "paymentMethod", "delivery", "operationDate", "upfront",
  "security", "payment", "term", "grace", "escalationPct", "link", "contractDuration", "startsOn", "endsOn", "serviceChargeUsd", "tenant", "note"] as const;
const WRITE_ON_CREATE = new Set((FIELDS.inventory ?? []).filter((f) => f.writeOnCreate).flatMap((f) => [f.key, ...(f.covers ?? [])]));
function keepFixed(input: UnitInput, before: UnitRecord | null, fixed: ReadonlySet<string>): UnitInput {
  if (!fixed.size) return input;
  const out: Record<string, unknown> = { ...input };
  const stored = (before ?? {}) as Record<string, unknown>, details = (before?.details ?? {}) as Record<string, unknown>;
  for (const k of INPUT_KEYS) {
    if (!fixed.has(k)) continue;
    // 2.36: the unit's owner and agent are entered on a new unit by whoever adds it, even when they can't see them after
    if (!before) { if (!WRITE_ON_CREATE.has(k)) out[k] = EMPTY[k]; continue; }
    const v = k in stored ? stored[k] : details[k];
    out[k] = v instanceof Date ? localDate(v) : v != null && typeof v === "object" && "toFixed" in v ? (v as Prisma.Decimal).toFixed(2) : v ?? undefined;
  }
  return out as UnitInput;
}

/**
 * 2.20 · the units the person can see (archived aside) that miss data (domain missingFields), newest first.
 * shortcut: checks every unit in memory (one light query), move to SQL if the inventory passes ~20k units.
 */
/**
 * Client 16/12 (Nancy): each tab of the sheet (الكل · Rent · Resale · Income · Primary · Rented · Sold) is a part of the
 * page of its own. One list serves them all through `view` / `type`, so the asked tab must be open: «closed» (an older
 * saved filter, Rented and Sold together) needs both. A closed sheet's own `type` filter is not a tab.
 */
const SHEET_TAB: Record<UnitType, string> = { Rent: "tabRent", Resale: "tabResale", Income: "tabIncome", Primary: "tabPrimary" };
function needSheetTab(me: CurrentUser, f: UnitFilters): void {
  if (f.view === "rented") return needPart(me, "inventory", "tabRented");
  if (f.view === "sold") return needPart(me, "inventory", "tabSold");
  if (f.view === "closed") { needPart(me, "inventory", "tabRented"); return needPart(me, "inventory", "tabSold"); }
  needPart(me, "inventory", f.type ? SHEET_TAB[f.type] : "tabAll");
}

async function missingUnits(repo: InventoryRepository, s: UnitScope, agentIds?: readonly string[]) {
  return (await repo.forMissingCheck(s, agentIds))
    .map((u) => ({ id: u.id, code: u.code, type: u.type, missing: missingFields({ ...u, photoCount: u._count.photos }, s.hidden) }))
    .filter((u) => u.missing.length);
}

/** The list's «ناقصها بيانات» filter (2.20) as the units it names. */
export async function withMissing(repo: InventoryRepository, s: UnitScope, f: UnitFilters): Promise<ListFilters> {
  const rentedIn = f.rentedTabId ? (await repo.rentedTabs()).find((t) => t.id === f.rentedTabId) : undefined;
  const g: ListFilters = rentedIn ? { ...f, rentedIn } : f;
  return f.missing == null ? g : { ...g, missingIds: (await missingUnits(repo, s)).map((u) => u.id) };
}

/** A unit as the client's PDF list shows it (no owner details). */
export interface ClientListUnit {
  id: string; code: string; type: string; project: string; area: string; floor: string | null; space: number; condition: string; parking: number;
  /** Rent: a month's rent · the others: the sale price */
  totalPrice: string | null;
  /** offered in part (Q20): the whole unit's space; `space` and `totalPrice` are then the client's part */
  splitOf: number | null;
}

type UnitData = ReturnType<typeof toData>;

/** The form → the sheet's columns: the total is computed (M-03 3.2), the one-type columns go to `details`. */
function toData(u: UnitInput) {
  const price = u.pricePerSqm ?? null;
  const details: Record<string, string | number> = {};
  const put = (k: string, v: string | number | undefined) => { if (v !== undefined) details[k] = v; };
  if (u.type === "Resale") put("delivery", u.delivery);
  if (u.type === "Rent") {
    put("delivery", u.delivery); put("operationDate", u.operationDate); put("upfront", u.upfront); put("security", u.security); put("payment", u.payment); put("term", u.term); put("grace", u.grace);
    put("escalationPct", u.escalationPct);
  }
  if (u.type === "Income") {
    put("link", u.link); put("contractDuration", u.contractDuration); put("startsOn", u.startsOn); put("endsOn", u.endsOn);
    put("escalationPct", u.escalationPct); put("serviceChargeUsd", u.serviceChargeUsd && toDecimal(fromDecimal(u.serviceChargeUsd))); put("tenant", u.tenant); put("note", u.note);
  }
  return {
    type: u.type, alsoType: u.alsoType ?? null, project: u.project, area: u.area, space: u.space, condition: u.condition, floor: u.floor ?? null, building: u.building ?? null,
    // one or the other: an employee, or an outside agent (client 14/12)
    parking: u.parking, agentId: u.agentId ?? null, outsideAgentId: u.agentId ? null : (u.outsideAgentId ?? null), ownerName: u.ownerName ?? null, ownerPhone: u.ownerPhone ?? null,
    pricePerSqm: price ? toDecimal(fromDecimal(price)) : null, totalPrice: price && u.space ? toDecimal(unitTotal(fromDecimal(price), u.space)) : null,
    leasePerSqm: u.type === "Income" && u.leasePerSqm ? toDecimal(fromDecimal(u.leasePerSqm)) : null,
    maintenance: u.maintenance ?? null, commission: u.commission ?? null, comment: u.comment ?? null,
    paymentMethod: u.type === "Rent" ? null : (u.paymentMethod ?? null),
    details, location: u.location ?? null, areaTabId: u.areaTabId ?? null, rentedTabId: u.rentedTabId ?? null,
    divisible: u.divisible, minSplit: u.divisible ? (u.minSplit ?? null) : null, splitNote: u.divisible ? (u.splitNote ?? null) : null,
    lastOwnerUpdateAt: dayStart(u.lastOwnerUpdateAt ?? localDate(new Date())),
  };
}

/** Field → [before, after] for what really changed (money as 2-place decimal strings, dates by instant). */
function diff(before: UnitRecord, after: UnitData): Record<string, [unknown, unknown]> {
  const norm = (v: unknown): string => {
    if (v == null) return "";
    if (v instanceof Date) return v.toISOString();
    if (typeof v === "object" && "toFixed" in v && typeof v.toFixed === "function") return (v as Prisma.Decimal).toFixed(2);
    if (typeof v === "object") return JSON.stringify(Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))));
    return String(v);
  };
  const out: Record<string, [unknown, unknown]> = {};
  for (const [k, a] of Object.entries(after)) {
    const b = (before as Record<string, unknown>)[k];
    if (norm(b) !== norm(a)) out[k] = [b instanceof Object && "toFixed" in b ? norm(b) : b, a];
  }
  return out;
}
