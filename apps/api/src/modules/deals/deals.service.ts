import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Prisma, PrismaClient } from "@places/db";
import { periodOf } from "@places/contracts";
import type { CancelDeal, CollectDeal, CreateDeal, EditCollection, DealCollected, DealCollection, DealDetail, DealExecution, DealFilters, DealForm, DealNote, DealPapers, DealRow, DealTcr, DealTlTiers, DealUnit, Paged, ReviewDeal, TodayLine } from "@places/contracts";
import { ACCRUED_PARENT, CHARITY_ACCOUNT, EXTERNAL_COMMISSION_DUE_NAME, EXTERNAL_COMMISSION_EXPENSE, INVOICE_PURCHASE_DUE_NAME, INVOICE_PURCHASE_EXPENSE, NO_DEDUCTIONS, OFFICE_MANAGER_COMMISSION_EXPENSE, OPS_COMMISSION_DUE, OPS_COMMISSION_EXPENSE, TAX_GAINS, CLIENTS_PARENT, SALES_COMMISSION_EXPENSE, SALES_COMMISSION_PARENT, TL_COMMISSION_EXPENSE, tlAdjustment, type CollectionSplit, type DealMoney, type DealPayment, type DealStatus, type DealType, type Deductions, type EntryLine, type SalesShare, asksRest, cancelProblem, changes, quarterBounds, collected, collectionDateProblem, collectionEditProblem, collectionLines, collectionProblem, collectionSplit, collectionStatus, deductionsProblem, localDate, remaining, restProblem, splitDeal, closedTooSoon, dealCode, dealSides, sellerSideOf, type SellerSide, executeProblem, commissionsValid, papersProblem, formatEGP, fromDecimal, reviewProblem, ruleRecipients, sellerApprovalProblem, signProblem, takesNote, tcrCode, toDecimal, unitName, type Piasters, tlCuts, effectiveTlPct, type TlCut } from "@places/domain";
import { esc, layout } from "../../core/documents/documents.service";
import { DocumentsSetupService } from "../settings/documents-setup.service";
import { SettingsService } from "../settings/settings.service";
import { PRISMA } from "../../core/database/database.module";
import { AuditService } from "../../core/audit/audit.service";
import { GrantsService } from "../../core/authz/grants.service";
import { NotificationsService } from "../../core/notifications/notifications.service";
import type { CurrentUser } from "../../core/auth/current-user.decorator";
import { ownedBy } from "../../core/authz/scope";
import { LeadsService } from "../leads/leads.service";
import { InventoryService } from "../inventory/inventory.service";
import { UnitsService } from "../inventory/units.service";
import { LeadRulesService } from "../leads/lead-rules.service";
import { LedgerService } from "../finance/ledger.service";
import { VouchersService } from "../finance/vouchers.service";
import { TargetsService } from "../kpis/targets.service";
import { type DealRecord, type DealRowRecord, DealsRepository } from "./deals.repository";
import { hideDetail, hideRow, mayChange } from "./deal-fields";

/** Out of scope or gone: the same answer, so it doesn't tell whether the deal exists. */
const NO_DEAL = "الصفقة دي مش موجودة";
/** A second review that raced the first one (double click, two tabs): the same words as reviewProblem. */
const REVIEWED = "الصفقة دي اتراجعت قبل كده";
const NOT_SALES = "اختار سيلز من القايمة";
const NO_TCR = "الـ TCR دي مش موجودة";
/** Only the number is left-to-right: «ج.م» inside an LTR run would come out as «م.ج» (core/documents). */
const egp = (p: Piasters) => `<span class="num">${(p / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}</span> ج.م`;
/** PENDING_REVIEW ↔ «Pending Review»: the API speaks the statuses the team uses (M-02 3.3). */
const toDb = (s: DealStatus) => s.toUpperCase().replace(/ /g, "_");
const label = (s: string) => s.split("_").map((w) => w[0] + w.slice(1).toLowerCase()).join(" ") as DealStatus;
const link = (id: string) => `/deals?open=${id}`;
/** A @db.Date column as its calendar day. */
const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
const dec = (v: { toFixed(n: number): string }): Piasters => fromDecimal(v.toFixed(2));
const PICK_REVENUE = "اختار نوع الإيراد (عمولات تسويق عقاري …)";
/**
 * client 2/12: a salesperson sees only his own TCR; finance and whoever approves deals see every one. A TCR made before
 * (one per collection for everyone on it) is seen by whoever is on it.
 */
const seesAllTcrs = (me: CurrentUser) => me.grants.can("finance", "view") || me.grants.can("deals", "approve");
const mayOpenTcr = (me: CurrentUser, t: { employeeId: string | null; signatures: Array<{ employeeId: string }> }) =>
  seesAllTcrs(me) || (t.employeeId ? t.employeeId === me.employeeId : t.signatures.some((s) => s.employeeId === me.employeeId));
/** client 2/12: what Ahmed typed on the collection (none = 0). */
const deductionsOf = (i: CollectDeal): Deductions => ({
  vat: i.vat ? fromDecimal(i.vat) : 0, incomeTax: i.incomeTax ? fromDecimal(i.incomeTax) : 0, invoicePurchase: i.invoicePurchase ? fromDecimal(i.invoicePurchase) : 0,
  external: i.externalCommission ? fromDecimal(i.externalCommission) : 0, charityPct: i.charityPct ?? 0,
  tlPct: 0, // client 14/12: worked out from each TL's tier (partsOf), not typed
});
type PaymentRecord = DealRecord["payments"][number];
const storedDeductions = (p: PaymentRecord): Deductions => ({
  vat: dec(p.vat), incomeTax: dec(p.incomeTax), invoicePurchase: dec(p.invoicePurchase), external: dec(p.externalCommission), charityPct: Number(p.charityPct), tlPct: Number(p.tlPct),
});
/**
 * «note» (M-02 3.1): the Office Manager (her review right, «deals: approve») or Finance («finance: edit») — not whoever
 * else holds «deals: edit», like the Sales Director (4.1: «يتابع ويراجع»).
 */
export const writesNote = (me: CurrentUser) => me.grants.can("deals", "approve") || me.grants.can("finance", "edit");

/**
 * M-02 · the Done Deal from the salesperson's registration to the Office Manager's approval (2.1 steps 1 · 5 · 6, Q9).
 * Collections, commissions, the Seller's approval by Manar and closing the unit come with their own tasks (5.3–5.5).
 */
@Injectable()
export class DealsService {
  constructor(
    @Inject(PRISMA) private readonly db: PrismaClient,
    private readonly repo: DealsRepository,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly grants: GrantsService,
    private readonly leads: LeadsService,
    private readonly inventory: InventoryService,
    private readonly rules: LeadRulesService,
    private readonly ledger: LedgerService,
    private readonly vouchers: VouchersService,
    private readonly letterhead: DocumentsSetupService,
    private readonly targets: TargetsService,
    private readonly settings: SettingsService,
    private readonly unitLocks: UnitsService,
  ) {
    targets.onTargetChange((tx, me, salesIds, months) => this.tlDue(tx, me, salesIds, months, localDate(new Date())));
  }

  /** M-02 4.1: a salesperson sees the deals they are on, a TL their team's, the managers all of them. */
  private scope(me: CurrentUser): Prisma.DealWhereInput {
    const own = ownedBy(me, "employeeId");
    return Object.keys(own).length ? { participants: { some: own } } : {};
  }

  async list(me: CurrentUser, f: DealFilters): Promise<Paged<DealRow>> {
    const hidden = me.fields.hidden("deals");
    const period = periodOf(f); // 14.12: by the deal's close date
    const [rows, total] = await this.repo.list(this.scope(me), f, f.status && toDb(f.status), !hidden.has("location"), period ? quarterBounds(period) : null);
    return { items: rows.map((r) => waitingSellers(hideRow(toRow(r), hidden), me)), total, page: f.page, pageSize: f.pageSize };
  }

  /**
   * 0.18 · «مهامي النهارده» (demo home.js), in my scope: the deals waiting for review (whoever approves deals), the Seller
   * waiting for Manar's approval (inventory: approve, as POST :id/seller), and the TCRs I'm on and haven't signed.
   */
  async today(me: CurrentUser): Promise<TodayLine[]> {
    const scope = this.scope(me), hidden = me.fields.hidden("deals");
    const [review, sellers, tcrs] = await Promise.all([
      me.grants.can("deals", "approve") ? this.list(me, { page: 1, pageSize: 100, status: "Pending Review" }).then((p) => p.items) : [],
      me.grants.can("inventory", "approve") ? this.repo.sellerWaiting(scope) : [],
      me.employeeId && me.grants.can("deals", "view") ? this.repo.unsignedTcrs(scope, me.employeeId) : [],
    ]);
    return [
      ...review.map((d): TodayLine => ({ kind: "dealReview", tone: "warn", id: d.id, values: { code: d.code, company: d.company, unit: d.unitCode } })),
      ...sellers.map((d): TodayLine => ({ kind: "dealSeller", tone: "warn", id: d.id, values: { code: d.code, seller: d.participants[0]?.employee.name ?? "—", unit: unitName({ code: d.unit.code, project: d.location, space: d.space }) } })),
      ...tcrs.map((t): TodayLine => ({ kind: "tcrSign", tone: "warn", id: t.deal.id, values: { tcr: tcrCode(t.code), code: t.deal.code, amount: hidden.has("payments") ? "" : t.payment.amount.toFixed(2) } })),
    ];
  }

  async get(me: CurrentUser, id: string): Promise<DealDetail> {
    const d = await this.repo.detail(this.scope(me), id);
    if (!d) throw new NotFoundException(NO_DEAL);
    const finance = me.grants.can("finance", "view");
    const ids = d.participants.filter((p) => p.side === "BUYER" || p.approved).map((p) => p.employee.id);
    // client 2/12: finance sees who has no commission % yet (the TCR would say 0%)
    const noPct = finance ? (await this.repo.schemes(ids)).filter((e) => !Number(e.commissionPct ?? 0)).map((e) => ({ id: e.id, name: e.name })) : [];
    const detail = toDetail(d, d.reviewedById ? await this.repo.userName(d.reviewedById) : null, { all: seesAllTcrs(me), me: me.employeeId, finance });
    // client 16/12 (Nancy): the drawer's sections are parts of the page — a closed one comes empty
    const open = (k: string) => me.parts.open("deals", k), notes = open("drawerNotes");
    const shown: DealDetail = {
      ...detail, noPct: notes ? noPct : [], reviewNote: notes ? detail.reviewNote : null,
      collections: open("drawerCollections") ? detail.collections : [], tcrs: open("drawerTcr") ? detail.tcrs : [],
    };
    return waitingSellers(hideDetail(shown, me.fields.hidden("deals")), me);
  }

  /** M-11 2.1: the deal a contract is uploaded on — in the caller's scope and on the sheet (approved, collected or not). */
  async forContract(me: CurrentUser, id: string) {
    const d = await this.repo.detail(this.scope(me), id);
    return d && takesNote(label(d.status)) ? { id: d.id, code: d.code, company: d.company, unitId: d.unit.id, unitCode: d.unit.code, leadId: d.leadId } : null;
  }

  /** «عقد جديد» (M-11): the caller's approved deals with no contract yet. */
  async contractable(me: CurrentUser) {
    const rows = await this.repo.contractable(this.scope(me), ["APPROVED", "PARTIALLY_COLLECTED", "FULLY_COLLECTED"]);
    return rows.map((d) => ({ id: d.id, code: d.code, company: d.company, unitCode: d.unit.code, type: d.type, space: d.space, location: d.location }));
  }

  /** «سجّل صفقة»: the caller's leads (with their company, 4 Nov meeting) and the salespeople for «حد معاك في الديل Buyer؟». */
  async form(me: CurrentUser): Promise<DealForm> {
    const [leads, salespeople] = await Promise.all([this.leads.dealLeads(me), this.repo.salespeople()]);
    // a lead pulled to the Draft shows in its own group; «كان عند …» only when it wasn't the caller's (demo deals.js dealNew)
    const from = await this.names(leads.map((l) => l.drafts[0]?.fromId).filter((x): x is string => !!x && x !== me.employeeId));
    return { leads: leads.map((l) => {
      const stay = l.draft === "draft" ? l.drafts[0] : undefined;
      return { id: l.id, code: l.code, name: l.name, company: l.company?.name ?? null,
        draft: stay ? { from: stay.fromId && stay.fromId !== me.employeeId ? from.get(stay.fromId) ?? null : null } : null };
    }), salespeople };
  }

  /** The unit picker follows the inventory's field rules (M-09): a hidden space or agent isn't sent, nor matched by the search. */
  async units(me: CurrentUser, q?: string): Promise<DealUnit[]> {
    const hidden = me.fields.hidden("inventory");
    const bySpace = !!q && /^\d+$/.test(q) && hidden.has("space");
    const units = (await this.inventory.forDeal(q)).filter((u) => !bySpace || [u.code, u.project].some((x) => x.toLowerCase().includes(q.toLowerCase())));
    const names = hidden.has("agent") ? new Map<string, string>() : await this.names(units.map((u) => u.agentId).filter((x): x is string => !!x));
    return units.map((u) => ({
      id: u.id, code: u.code, project: u.project, space: hidden.has("space") ? 0 : u.space, type: u.type,
      agent: u.agentId && !hidden.has("agent") ? { id: u.agentId, name: names.get(u.agentId) ?? "" } : null,
    }));
  }

  /**
   * 2.1 steps 1 · 5 · 9: the salesperson registers the deal the day it closes. Company and source come from the lead,
   * the location and the Seller (the unit's agent, waiting for Manar) from the unit. It waits for the Office Manager (Q9).
   */
  async create(me: CurrentUser, sheet: CreateDeal): Promise<DealDetail> {
    // M-09: type and space the person may not set come from the unit. The expected commission has nowhere else to come
    // from, so «read only» on it means «not changed after registering»: only a hidden one starts empty (review 13)
    const fixed = me.fields.fixed("deals"), hidden = me.fields.hidden("deals");
    const owner = hidden.has("commissionOwner") ? 0 : fromDecimal(sheet.commissionOwner), client = hidden.has("commissionClient") ? 0 : fromDecimal(sheet.commissionClient);
    if (!commissionsValid(owner, client)) throw new BadRequestException("العمولة المتوقعة مينفعش تبقى بالسالب");
    const [lead] = await this.leads.dealLeads(me, sheet.leadId);
    if (!lead) throw new NotFoundException("الليد ده مش موجود أو مبقاش معاك");
    // Nancy 14/12: a unit from the inventory, or one that isn't there yet (added below, in the deal's transaction)
    const picked = sheet.unitId ? await this.inventory.openForDeal(sheet.unitId) : null;
    if (sheet.unitId && !picked) throw new BadRequestException("الوحدة دي مش متاحة · اختار من القايمة");
    const input: CreateDeal = {
      ...sheet,
      ...(picked && fixed.has("type") ? { type: picked.type as DealType } : {}),
      ...(picked && fixed.has("space") ? { space: me.fields.hidden("inventory").has("space") ? 0 : picked.space } : {}),
    };
    const stay = lead.draft === "draft" ? lead.drafts[0] : undefined;
    // a lead in the Draft is closed by the salesperson it was pulled from (demo: «me = l.draft.from»)
    const closer = stay?.fromId ?? lead.assignedToId ?? me.employeeId;
    if (!closer) throw new BadRequestException("الليد ده مش مع سيلز");
    // client 14/12: a unit outside the inventory sheet, or one whose agent Manar marked «Company», has no Seller
    const sellerSide = sellerSideOf({ inSheet: !!picked, agentIsCompany: !!picked && await this.inventory.isCompanyAgent(picked) });
    const { buyers, sellers } = dealSides(closer, input.withMe, picked?.agentId ?? null, sellerSide);
    if ((await this.repo.salespeople(input.withMe)).length !== new Set(input.withMe).size) throw new BadRequestException(NOT_SALES);
    const company = lead.company?.name ?? lead.name;
    const closedAt = new Date();
    const { close } = await this.rules.get();
    const tooSoon = closedTooSoon(lead.createdAt, closedAt, close.alarmH); // Q13 · 5.6
    // client 14/12: closed from the Taken back → Alarm, out of the target until the Office Manager says otherwise
    const fromTakenBack = !!stay;
    const offTarget = tooSoon || fromTakenBack;

    const created = await this.db.$transaction(async (tx) => {
      const [{ n }] = (await this.repo.nextCode(tx)) as [{ n: bigint }];
      const code = dealCode(n);
      const unit = picked ?? await this.inventory.fromDeal(tx, me, sheet.newUnit!, input.type);
      const data = {
        code, leadId: lead.id, unitId: unit.id, type: input.type, space: input.space, location: unit.project, company, source: lead.channel,
        commissionOwner: toDecimal(owner), commissionClient: toDecimal(client), closedAt, offTarget, fromTakenBack, sellerSide, createdById: me.id,
      };
      const deal = await this.repo.create(tx, {
        ...data,
        participants: { create: [...buyers.map((employeeId) => ({ employeeId, side: "BUYER" as const })), ...sellers.map((employeeId) => ({ employeeId, side: "SELLER" as const, approved: false }))] },
      });
      await this.audit.record({ module: "deals", entity: "Deal", entityId: deal.id, action: "create", userId: me.id, after: { ...data, buyers, sellers } }, tx);
      const back = stay ? await this.leads.backFromDraft(tx, me, lead, code) : null;
      await this.leads.markDoneDeal(tx, me, lead, `اتسجّلت صفقة ${code} على ${unitName({ code: unit.code, project: unit.project, space: input.space })}`);
      await this.clientAccount(tx, me, { id: deal.id, company }); // client 2/12: the client's own account under 113 opens with the Done Deal
      return { id: deal.id, code, back, added: picked ? null : unit };
    });
    if (created.back) await this.leads.notifyBackFromDraft(lead, created.back, created.code);
    if (created.added) await this.inventory.notifyFromDeal(created.added.code, created.added.project, me.name);
    // who hears of a new Done Deal and on which channels is «قواعد الليدز ← الإقفال» (1.29), like the demo
    const holder = await this.repo.account(closer);
    const to = ruleRecipients(close.notify, { ownerUserId: holder?.userId ?? null, ownerTlUserId: holder?.teamLeader?.userId ?? null });
    const alarm = fromTakenBack ? `Alarm: اتقفلت والليد في الـ Taken back · متدخلش في التارجت إلا لو وافقتي · ` // i18n-part: the whole deal.done text has its pair
      : tooSoon ? `Alarm: اتسجّلت وقت القفل (اتعملت واتقفلت في خلال ${close.alarmH} ساعة) · متدخلش في التارجت · ` : ""; // i18n-part: the whole deal.done text has its pair
    await this.notifications.notify({ event: "deal.done", link: link(created.id), to, channels: [...close.notify.ch], text: `${alarm}Done Deal جديدة ${created.code} مستنية مراجعتك · ${company}` });
    return this.get(me, created.id);
  }

  /**
   * Q9: the Office Manager reviews the Done Deal once. She may correct any field first (every change audited old →
   * new); approving puts it on the done-deals sheet and tells the accountant to collect, rejecting sends it back to
   * the salespeople with the reason.
   */
  async review(me: CurrentUser, id: string, sheet: ReviewDeal): Promise<DealDetail> {
    // M-09: a field she may not change keeps its stored value (the form sends them all)
    const fixed = me.fields.fixed("deals");
    const input: ReviewDeal = Object.fromEntries(Object.entries(sheet).filter(([k]) => !fixed.has(k))) as ReviewDeal;
    let lockNotify: (() => Promise<unknown>) | undefined;
    const result = await this.db.$transaction(async (tx) => {
      await this.repo.lock(tx, id); // then read: an approve and a reject at once — the second sees it reviewed and is refused
      const d = await this.repo.detail(this.scope(me), id, tx);
      if (!d) throw new NotFoundException(NO_DEAL);
      const problem = reviewProblem(label(d.status), input.decision, input.reason);
      if (problem) throw new BadRequestException(problem);
      const reviewed = { reviewedById: me.id, reviewedAt: new Date() };
      if (input.decision === "reject") {
        if (!(await this.repo.review(tx, id, { status: "REJECTED", reviewNote: input.reason!, ...reviewed }))) throw new ConflictException(REVIEWED);
        await this.audit.record({ module: "deals", entity: "Deal", entityId: id, action: "reject", userId: me.id, before: { status: d.status }, after: { status: "REJECTED", reason: input.reason } }, tx);
        return d;
      }
      const edits = await this.corrections(d, input);
      const { buyers, ...fields } = edits?.after ?? {};
      if (!(await this.repo.review(tx, id, { status: "APPROVED", ...reviewed, ...fields }))) throw new ConflictException(REVIEWED);
      if (buyers) await this.repo.setBuyers(tx, id, buyers as string[]);
      // 5.5 · M-02 6.2 · Q16: the approved deal locks its unit's side; Manar (Rent) / Randa (Resale, Income) confirm the close
      lockNotify = (await this.unitLocks.lock(d.unit.id, id, { type: (input.type ?? d.type) as DealType, userId: me.id }, tx)).notify;
      await this.audit.record({ module: "deals", entity: "Deal", entityId: id, action: "approve", userId: me.id,
        before: { status: d.status, ...edits?.before }, after: { status: "APPROVED", ...edits?.after } }, tx);
      return d;
    });
    await lockNotify?.(); // «أكّد قفل الوحدة» for Manar / Randa, now that the approval is committed
    await this.announce(result, input);
    return this.get(me, id);
  }

  /**
   * «note» (M-02 3.1 · 2.3): the Office Manager or Finance write a comment on a deal on the sheet. client 2/12: only the
   * comment — «التارجت يتحسب بمبلغ» is gone (an amount stored before still reads as it did).
   */
  async setNote(me: CurrentUser, id: string, input: DealNote): Promise<DealDetail> {
    // M-02 3.1 names the Office Manager and Finance; the Sales Director holds «deals: edit» but only «يتابع ويراجع» (4.1)
    if (!writesNote(me)) throw new ForbiddenException("الـ note بيكتبها الـ Office Manager أو المالية بس");
    await this.db.$transaction(async (tx) => {
      const d = await this.repo.detail(this.scope(me), id, tx);
      if (!d) throw new NotFoundException(NO_DEAL);
      if (!takesNote(label(d.status))) throw new BadRequestException("الـ note بتتكتب على صفقة اتوافق عليها بس");
      // M-09: a note the person may not change keeps what's stored
      if (me.fields.fixed("deals").has("note")) return;
      const diff = changes({ note: d.note }, { note: input.note || null });
      if (!diff) return;
      await this.repo.update(tx, id, { note: input.note || null });
      await this.audit.record({ module: "deals", entity: "Deal", entityId: id, action: "note", userId: me.id, ...diff }, tx);
    });
    return this.get(me, id);
  }

  /**
   * M-02 3.1 «ميعاد تنفيذ الصفقة» (Office Manager) for KPI 2202 (the worker's dealExec): the due date, and «اتنفذت»
   * recorded once as today's Cairo date. Both audited old → new.
   */
  async setExecution(me: CurrentUser, id: string, input: DealExecution): Promise<DealDetail> {
    mayChange(me.fields.fixed("deals"), "execution");
    await this.db.$transaction(async (tx) => {
      const d = await this.repo.detail(this.scope(me), id, tx);
      if (!d) throw new NotFoundException(NO_DEAL);
      if (input.executed) {
        const problem = executeProblem(label(d.status), !!d.executedAt);
        if (problem) throw new BadRequestException(problem);
      } else if (!takesNote(label(d.status))) throw new BadRequestException("ميعاد التنفيذ بيتحدد على صفقة اتوافق عليها بس");
      const now = { execDueAt: day(d.execDueAt), executedAt: day(d.executedAt) };
      const next = { execDueAt: input.execDueAt, executedAt: input.executed ? localDate(new Date()) : undefined };
      const diff = changes(now, next);
      if (!diff) return;
      await this.repo.update(tx, id, {
        ...(next.execDueAt ? { execDueAt: new Date(`${next.execDueAt}T00:00:00Z`) } : {}),
        ...(next.executedAt ? { executedAt: new Date(`${next.executedAt}T00:00:00Z`) } : {}),
      });
      await this.audit.record({ module: "deals", entity: "Deal", entityId: id, action: "execution", userId: me.id, ...diff }, tx);
    });
    return this.get(me, id);
  }

  /**
   * M-02 3.1 «مراجعة أوراق الصفقة (عقد، تفويض، تسجيل)» (Finance) for KPI «صفر أخطاء» (the worker's paperErrors).
   * A later review replaces the earlier one (audited); an error tells the Office Manager, like the demo.
   */
  async setPapers(me: CurrentUser, id: string, input: DealPapers): Promise<DealDetail> {
    mayChange(me.fields.fixed("deals"), "papers");
    const d = await this.db.$transaction(async (tx) => {
      const d = await this.repo.detail(this.scope(me), id, tx);
      if (!d) throw new NotFoundException(NO_DEAL);
      const problem = papersProblem(label(d.status), input.ok, input.note);
      if (problem) throw new BadRequestException(problem);
      const next = { papersOk: input.ok, papersNote: input.ok ? null : input.note!.trim() };
      const diff = changes({ papersOk: d.papersOk, papersNote: d.papersNote }, next);
      if (!diff) return null;
      await this.repo.update(tx, id, next);
      await this.audit.record({ module: "deals", entity: "Deal", entityId: id, action: "papers", userId: me.id, ...diff }, tx);
      return d;
    });
    if (d && !input.ok) await this.notifications.notify({ event: "deal.papers", link: link(id), text: `أوراق ${d.code} فيها خطأ: ${input.note!.trim()}` });
    return this.get(me, id);
  }

  /**
   * «سجّل تحصيل» (5.3, the accountant's meeting 4 Nov · client 2/12): a receive voucher (9.11) into the chosen safe / bank
   * against the client's account (113…), and one entry booking its revenue and every deduction (collectionLines). Any
   * amount, less or more than expected; less → «فاضل فلوس من الصفقة؟» (لأ closes it, أيوه keeps the remainder and its day).
   * Each salesperson sharing it gets his own TCR on his share of the NET. Fully collected: each salesperson's commission
   * becomes due under 21103.
   */
  async collect(me: CurrentUser, id: string, input: CollectDeal): Promise<DealCollected> {
    mayChange(me.fields.fixed("deals"), "collected"); // a collection changes what's collected (M-09)
    const amount = fromDecimal(input.amount);
    const ded = deductionsOf(input);
    const [lines, s] = await Promise.all([this.vouchers.commissionLines(), this.settings.all()]);
    if (!lines.some((l) => l.id === input.revenueId)) throw new BadRequestException(PICK_REVENUE);
    const dedProblem = deductionsProblem(amount, ded, s.charityPcts);
    if (dedProblem) throw new BadRequestException(dedProblem);
    const { result, signers } = await this.db.$transaction(async (tx) => {
      await this.repo.lock(tx, id); // then read: the status must be the one after any collection running right now
      const d = await this.repo.detail(this.scope(me), id, tx);
      if (!d) throw new NotFoundException(NO_DEAL);
      const money = toMoney(d, d.payments);
      const date = input.date ?? localDate(new Date());
      const problem = collectionProblem(money, amount) ?? collectionDateProblem(date, localDate(d.closedAt), localDate(new Date()));
      if (problem) throw new BadRequestException(problem);
      let split = collectionSplit(amount, ded, s.officeManagerPct);
      const probe: DealMoney = { ...money, payments: [...money.payments, { side: input.side, amount, net: split.net }] };
      const answer = input.more === undefined ? undefined : { more: input.more, rest: input.rest ? fromDecimal(input.rest) : undefined, dueOn: input.restDueOn };
      const restIssue = restProblem(probe, answer, date);
      if (restIssue) throw new BadRequestException(restIssue);
      const asked = asksRest(probe);
      const closes = asked && input.more === false, rest = asked && input.more ? fromDecimal(input.rest!) : null;
      const client = await this.clientAccount(tx, me, d);
      const from = input.side === "owner" ? "من الـ Owner" : "من الـ Client";
      const saved = await this.vouchers.recordDealCollection(me, { toId: input.toId, clientAccountId: client.id, amount: input.amount, party: d.company, ref: d.code, memo: `تحصيل عمولة ${d.code} ${from}`, date }, tx);
      const shares = await this.sharesOf(tx, money, input.side, amount, split.net);
      const ops = 0; // client 14/12: no operations % on a collection any more (they get a fixed quarterly bonus)
      const payment = await this.repo.addPayment(tx, {
        dealId: id, side: input.side, amount: toDecimal(amount), receivedAt: new Date(`${date}T00:00:00Z`), accountId: input.toId, recordedById: me.id, moveId: saved.move.id,
        revenueId: input.revenueId, ...paymentMoney(split, ops), closes, invoice: input.invoice ?? null, rest: rest == null ? null : toDecimal(rest), restDueOn: rest == null ? null : new Date(`${input.restDueOn}T00:00:00Z`),
      });
      // client 14/12: each TL's % from the tier their team reached this year — with this collection in, so it's read after it's saved
      const parts = await this.partsOf(tx, split, shares, date);
      split = parts.split;
      await this.saveTlCuts(tx, payment.id, parts.cuts, split, ops);
      // a deal collected before 2/12 had Places' whole commission booked as revenue at its first collection
      const booked = money.payments.some((p) => p.net == null);
      const entry = await this.postCollection(tx, me, d, { paymentId: payment.id, split, ops, cashId: input.toId, revenueId: input.revenueId, clientId: client.id, booked, date, parts });
      // 5.12 · client 2/12: a TCR per salesperson on this collection, with only his share of its NET and his commission
      const tcrs = await this.addTcrs(tx, d.id, payment.id, shares);
      const after: DealMoney = { ...money, payments: [...money.payments, { side: input.side, amount, net: split.net, closes, rest }] };
      const status = collectionStatus(after);
      await this.repo.update(tx, id, { status: toDb(status) as never });
      await this.audit.record({ module: "deals", entity: "Deal", entityId: id, action: "collect", userId: me.id,
        before: { status: d.status, collected: toDecimal(collected(money)) },
        after: { status: toDb(status), collected: toDecimal(collected(after)), side: input.side, amount: input.amount, payment: payment.id, move: saved.move.no, entry: entry?.no ?? null,
          ...paymentMoney(split, ops), closes, invoice: input.invoice ?? null, rest: rest == null ? null : toDecimal(rest), restDueOn: rest == null ? null : input.restDueOn, tcrs: tcrs.map((t) => t.code) } }, tx);
      if (status === "Fully Collected") await this.commissionsDue(tx, me, d, after, date);
      await this.tlDue(tx, me, [...after.buyers, ...after.sellers], [date.slice(0, 7)], date); // 5.8: only a month the tiers already posted (before 2/12)
      return { signers: tcrs, result: { status, collected: toDecimal(collected(after)), remaining: toDecimal(remaining(after)), net: toDecimal(split.net), move: saved.move.no, entry: saved.move.entry.no, tcrs: tcrs.map((t) => t.code), code: d.code } };
    });
    const { code, ...out } = result;
    const users = new Map((await this.repo.employeeNames(signers.map((t) => t.employeeId))).map((e) => [e.id, e.userId]));
    for (const t of signers) await this.notifications.notify({ event: "deal.tcr", userIds: [users.get(t.employeeId)!].filter(Boolean), link: link(id), text: `${t.code}: TCR جديدة على ${code} · امضي عليها` });
    // 9.15: fully collected → the accountant pays each salesperson's commission («صرف عمولة سيلز»)
    if (out.status === "Fully Collected") await this.notifications.notify({ event: "finance.commission_due", link: "/finance", text: `${code} اتحصّلت بالكامل · عمولات السيلز عليها بقت مستحقة` });
    return me.fields.hidden("deals").has("remaining") ? { ...out, remaining: "" } : out;
  }

  /** client 2/12: each salesperson's share of one collection's NET, at his scheme % (HR ← the employee ← «نسبة العمولة»). */
  private async sharesOf(tx: Prisma.TransactionClient, money: DealMoney, side: "owner" | "client", amount: Piasters, net: Piasters) {
    const people = new Map((await this.repo.schemes([...money.buyers, ...money.sellers], tx)).map((e) => [e.id, Number(e.commissionPct ?? 0)]));
    return splitDeal({ ...money, targetBase: null, payments: [{ side, amount, net }] }, (sid) => people.get(sid) ?? 0);
  }

  /**
   * client 2/12: who Nancy's % and the TL's % are owed to — the Office Manager, and the Team Leaders of the people sharing
   * the NET (tlParts). Nobody to owe it to (no Office Manager, nobody with a TL) → that part is 0, so nothing is booked.
   */
  private async partsOf(tx: Prisma.TransactionClient, split: CollectionSplit, shares: SalesShare[], date: string) {
    const om = split.officeManager ? await this.repo.officeManager(tx) : null;
    // client 14/12 (Ahmed Ashraf): no % picked — each TL's own tier for the year so far (TargetsService.tlYearTiers)
    const tlOf = await this.repo.teamLeadersOf(shares.map((x) => x.salesId), tx);
    const names = new Map([...tlOf.values()].flatMap((t) => (t ? [[t.id, t.name] as const] : [])));
    const tiers = await this.targets.tlYearTiers([...names.keys()], date, tx);
    const cuts = tlCuts(split.net, shares, (sid) => tlOf.get(sid)?.id ?? null, (id) => tiers.get(id)?.pct ?? 0).filter((c) => c.amount > 0);
    const tls = cuts.map((c) => ({ id: c.tlId, name: names.get(c.tlId)!, amount: c.amount }));
    return { om, tls, cuts, split: { ...split, officeManager: om ? split.officeManager : 0, tlPct: effectiveTlPct(split.net, cuts), tl: tls.reduce((t, x) => t + x.amount, 0) } };
  }

  /** client 14/12: the collection's TL money as worked out, and each TL's cut of it (what 31/12 settles from). */
  private async saveTlCuts(tx: Prisma.TransactionClient, paymentId: string, cuts: TlCut[], split: CollectionSplit, ops: Piasters) {
    await this.repo.updatePayment(tx, paymentId, paymentMoney(split, ops));
    await tx.tlCut.deleteMany({ where: { paymentId } });
    if (cuts.length) await tx.tlCut.createMany({ data: cuts.map((c) => ({ paymentId, tlId: c.tlId, base: toDecimal(c.base), pct: c.pct, amount: toDecimal(c.amount) })) });
  }

  /** client 14/12: the deal's TLs and the tier % each has reached this year — shown on «سجّل تحصيل» before it's saved. */
  async tlTiers(me: CurrentUser, id: string): Promise<DealTlTiers> {
    const d = await this.repo.detail(this.scope(me), id);
    if (!d) throw new NotFoundException(NO_DEAL);
    const money = toMoney(d, d.payments);
    const tlOf = await this.db.$transaction((tx) => this.repo.teamLeadersOf([...money.buyers, ...money.sellers], tx));
    const tls = [...new Map([...tlOf.values()].flatMap((t) => (t ? [[t.id, t.name] as const] : [])))];
    const tiers = await this.targets.tlYearTiers(tls.map(([tlId]) => tlId), localDate(new Date()));
    return { tls: tls.map(([tlId, name]) => ({ name, pct: tiers.get(tlId)?.pct ?? 0, achievedPercent: Math.round((tiers.get(tlId)?.achievedPercent ?? 0) * 10) / 10 })) };
  }

  /** client 2/12: the collection's own entry (source «deal-collection»), its revenue and deductions; null when there's nothing to book. */
  private async postCollection(tx: Prisma.TransactionClient, me: CurrentUser, d: { code: string; company: string }, p: {
    paymentId: string; split: CollectionSplit; ops: Piasters; cashId: string; revenueId: string; clientId: string; booked: boolean; date: string;
    parts: { om: { id: string; name: string } | null; tls: Array<{ id: string; name: string; amount: Piasters }> };
  }) {
    const { accounts } = await this.ledger.balances(tx);
    const s = p.split;
    const code = (c: string, amount: Piasters) => {
      if (!amount) return "";
      const a = accounts.find((x) => x.code === c);
      if (!a) throw new BadRequestException(`الحساب ${c} مش موجود في الشجرة`);
      return a.id;
    };
    const named = async (name: string, amount: Piasters) => (amount ? (await this.ledger.namedAccount(me, ACCRUED_PARENT, name, tx)).id : "");
    const party = async (x: { id: string; name: string }) => (await this.ledger.partyAccount(me, SALES_COMMISSION_PARENT, { type: "sales", id: x.id, name: x.name }, tx)).id;
    const tls = [];
    for (const t of p.parts.tls) tls.push({ accountId: await party(t), amount: t.amount });
    const lines = collectionLines({ ...s, ops: p.ops }, {
      client: p.clientId, revenue: p.revenueId, taxGains: code(TAX_GAINS, s.taxes),
      invoiceExpense: code(INVOICE_PURCHASE_EXPENSE, s.invoicePurchase), invoiceDue: await named(INVOICE_PURCHASE_DUE_NAME, s.invoicePurchase),
      externalExpense: code(EXTERNAL_COMMISSION_EXPENSE, s.external), externalDue: await named(EXTERNAL_COMMISSION_DUE_NAME, s.external),
      opsExpense: code(OPS_COMMISSION_EXPENSE, p.ops), opsDue: code(OPS_COMMISSION_DUE, p.ops),
      officeManagerExpense: code(OFFICE_MANAGER_COMMISSION_EXPENSE, s.officeManager), officeManagerDue: p.parts.om && s.officeManager ? await party(p.parts.om) : null,
      tlExpense: code(TL_COMMISSION_EXPENSE, s.tl), tls, charity: code(CHARITY_ACCOUNT, s.charity), cash: p.cashId,
    }, p.booked);
    if (!lines) return null;
    return this.ledger.post(me, { date: p.date, nature: "إيراد تحصيل عمولة وخصوماته", source: "deal-collection", sourceId: p.paymentId, memo: `تحصيل ${d.code} · ${d.company}`, lines }, tx);
  }

  /** 5.12 · client 2/12: one TCR per salesperson sharing the collection (codes from the one company sequence). */
  private async addTcrs(tx: Prisma.TransactionClient, dealId: string, paymentId: string, shares: SalesShare[]) {
    const out: Array<{ code: string; employeeId: string }> = [];
    for (const x of shares) {
      const [{ n }] = (await this.repo.nextTcr(tx)) as [{ n: bigint }];
      await this.repo.addTcr(tx, { code: Number(n), dealId, paymentId, employeeId: x.salesId, share: toDecimal(x.share), pct: x.schemePercent, commission: toDecimal(x.commission) });
      out.push({ code: tcrCode(n), employeeId: x.salesId });
    }
    return out;
  }

  /**
   * 5.15 «تعديل يدوي» (M-07 · demo deals.js payEdit): Finance corrects a recorded collection (opened from any of its
   * TCRs). Its voucher's entry is reversed and posted again with the right amount; client 2/12: its own entry too — the
   * amounts typed off it stay, the NET and the % parts follow — and each salesperson's TCR takes his new share. The
   * deal's status follows; the audit keeps the old and new amount with the reason; every signature on it starts again.
   */
  async editCollection(me: CurrentUser, id: string, tcrId: string, input: EditCollection): Promise<DealDetail> {
    mayChange(me.fields.fixed("deals"), "collected"); // it changes what's collected (M-09)
    const amount = fromDecimal(input.amount);
    const out = await this.db.$transaction(async (tx) => {
      await this.repo.lock(tx, id);
      const d = await this.repo.detail(this.scope(me), id, tx);
      const t = d?.tcrs.find((x) => x.id === tcrId);
      if (!d || !t) throw new NotFoundException(NO_TCR);
      const money = toMoney(d, d.payments);
      const i = d.payments.findIndex((x) => x.id === t.payment.id);
      const p = d.payments[i]!;
      const old = dec(p.amount), legacy = p.net == null;
      const ded = legacy ? NO_DEDUCTIONS : storedDeductions(p);
      let split = collectionSplit(amount, ded, Number(p.officeManagerPct));
      const after: DealMoney = { ...money, payments: money.payments.map((x, j) => (j === i ? { ...x, amount, net: legacy ? null : split.net } : x)) };
      const problem = collectionEditProblem(money, after, old, amount, input.reason) ?? (legacy ? null : deductionsProblem(amount, ded, [ded.charityPct]));
      if (problem) throw new BadRequestException(problem);
      if (!p.moveId) throw new BadRequestException("التحصيل ده مالوش سند قبض متسجّل · عدّله من القيود");
      const code = tcrCode(t.code);
      const posted = await this.vouchers.correctDealCollection(me, p.moveId, amount, `تعديل تحصيل ${d.code} · ${code}: ${input.reason}`, tx);
      await this.repo.correctPayment(tx, p.id, { amount: toDecimal(amount), editedFrom: toDecimal(old), editReason: input.reason });
      let entry: string | null = null;
      if (!legacy) {
        const reversed = await this.ledger.reverse(me, "deal-collection", p.id, `تعديل تحصيل ${d.code} · ${code}`, tx);
        const shares = await this.sharesOf(tx, money, p.side as "owner" | "client", amount, split.net);
        const parts = await this.partsOf(tx, split, shares, localDate(p.receivedAt));
        split = parts.split;
        const ops = 0; // client 14/12: no operations % on a collection any more (they get a fixed quarterly bonus)
        await this.saveTlCuts(tx, p.id, parts.cuts, split, ops);
        const booked = money.payments.some((x) => x.net == null);
        const client = await this.clientAccount(tx, me, d);
        entry = (await this.postCollection(tx, me, d, { paymentId: p.id, split, ops, cashId: p.accountId, revenueId: p.revenueId!, clientId: client.id, booked, date: localDate(new Date()), parts }))?.no ?? reversed.join(" · ");
        await this.repo.updatePayment(tx, p.id, paymentMoney(split, ops));
        for (const x of d.tcrs.filter((y) => y.payment.id === p.id && y.employeeId)) {
          const sh = shares.find((y) => y.salesId === x.employeeId);
          if (sh) await this.repo.setTcrMoney(tx, x.id, { share: toDecimal(sh.share), pct: sh.schemePercent, commission: toDecimal(sh.commission) });
        }
      }
      // 5.12: a signature is for the amount signed; the corrected TCRs go back to everyone who had signed them
      const resigners = [...new Set(d.tcrs.filter((x) => x.payment.id === p.id).flatMap((x) => x.signatures.filter((y) => y.signedAt).map((y) => y.employeeId)))];
      if (resigners.length) await this.repo.resetSignatures(tx, p.id);
      const status = collectionStatus(after);
      if (status !== money.status) await this.repo.update(tx, id, { status: toDb(status) as never });
      await this.audit.record({ module: "deals", entity: "Tcr", entityId: tcrId, action: "edit-collection", userId: me.id,
        before: { amount: toDecimal(old), status: d.status, collected: toDecimal(collected(money)) },
        after: { amount: toDecimal(amount), status: toDb(status), collected: toDecimal(collected(after)), reason: input.reason, tcr: code, ...posted, ...(entry ? { collectionEntry: entry } : {}), ...(legacy ? {} : { net: toDecimal(split.net) }), ...(resigners.length ? { signaturesReset: resigners } : {}) } }, tx);
      const date = localDate(new Date());
      if (status === "Fully Collected" && money.status !== "Fully Collected") await this.commissionsDue(tx, me, d, after, date);
      else if (status === "Fully Collected") await this.commissionsCorrected(tx, me, d, after, date, code);
      await this.tlDue(tx, me, [...after.buyers, ...after.sellers], [p.receivedAt.toISOString().slice(0, 7)], date); // 5.8: the month's collections changed
      return { full: status === "Fully Collected" && money.status !== "Fully Collected", code: d.code, tcr: code, resigners };
    });
    if (out.resigners.length) {
      const userIds = (await this.repo.employeeNames(out.resigners)).map((e) => e.userId);
      await this.notifications.notify({ event: "deal.tcr", userIds, link: link(id), text: `${out.tcr}: مبلغ الـ TCR على ${out.code} اتعدّل · امضي عليها تاني` });
    }
    if (out.full) await this.notifications.notify({ event: "finance.commission_due", link: "/finance", text: `${out.code} اتحصّلت بالكامل · عمولات السيلز عليها بقت مستحقة` });
    return this.get(me, id);
  }

  /** 5.12: a salesperson on the TCR signs it, once; the time is kept and audited. */
  async sign(me: CurrentUser, id: string, tcrId: string): Promise<DealDetail> {
    await this.db.$transaction(async (tx) => {
      const t = await this.repo.tcr(this.scope(me), id, tcrId, tx);
      if (!t || !mayOpenTcr(me, t)) throw new NotFoundException(NO_TCR);
      const problem = signProblem(t.signatures, me.employeeId, label(t.deal.status));
      if (problem) throw new BadRequestException(problem);
      const signedAt = new Date();
      if (!(await this.repo.sign(tx, tcrId, me.employeeId!, signedAt)).count) throw new BadRequestException("مضيت عليها قبل كده");
      await this.audit.record({ module: "deals", entity: "Tcr", entityId: tcrId, action: "sign", userId: me.id,
        before: { signedAt: null }, after: { tcr: tcrCode(t.code), employeeId: me.employeeId, signedAt: signedAt.toISOString() } }, tx);
    });
    return this.get(me, id);
  }

  /**
   * 5.13: the TCR as a PDF page like the demo's (the client's own sample «Tcr 182» hasn't arrived yet): Places' letterhead
   * (12.12 entity), the collection and who signed. client 2/12: a salesperson's TCR shows only his share of the NET, his %
   * and his commission — no taxes, no other deductions, nobody else's figures; a TCR made before keeps everyone's split.
   * DocumentsService.pdf() adds the Super Admin's signature and stamp.
   */
  async tcrDocument(me: CurrentUser, id: string, tcrId: string): Promise<{ name: string; html: string }> {
    const d = await this.repo.detail(this.scope(me), id);
    const t = d && d.tcrs.find((x) => x.id === tcrId);
    if (!d || !t || !mayOpenTcr(me, t)) throw new NotFoundException(NO_TCR);
    const side = (eid: string) => d.participants.find((p) => p.employee.id === eid)?.side;
    const signed = new Map(t.signatures.map((s) => [s.employeeId, s.signedAt]));
    const ids = t.signatures.map((s) => s.employeeId);
    const people = new Map((await this.repo.schemes(ids, this.db)).map((e) => [e.id, e]));
    const rows = t.employeeId
      ? [{ salesId: t.employeeId, side: side(t.employeeId) === "SELLER" ? "seller" : "buyer", share: dec(t.share!), schemePercent: Number(t.pct), commission: dec(t.commission!) }]
      // the split on this collection alone, between the people the TCR was made for
      : splitDeal({ ...toMoney(d, [t.payment]), targetBase: null, buyers: ids.filter((x) => side(x) === "BUYER"), sellers: ids.filter((x) => side(x) === "SELLER") }, (sid) => Number(people.get(sid)?.commissionPct ?? 0));
    const head = await this.letterhead.letterhead("places");
    const code = tcrCode(t.code), date = t.payment.receivedAt.toISOString().slice(0, 10);
    // M-09: a hidden location, amount or split isn't printed (the amount tells each share too)
    const hidden = me.fields.hidden("deals"), amount = !hidden.has("payments"), split = amount && !hidden.has("shares");
    const kv: [string, string][] = [["الصفقة", `${d.code} · ${d.company}`], ["الوحدة", hidden.has("location") ? d.unit.code : `${d.unit.code} · ${d.location}`], ["تاريخ التحصيل", date],
      ["التحصيل", t.payment.side === "owner" ? "تحصيل من الـ Owner" : "تحصيل من الـ Client"]];
    // his TCR: the NET he's accounted on, not what came in (client 2/12); before: the amount collected
    const figure = t.employeeId ? ["الصافي اللي بتتحاسب عليه", rows[0]!.share] as const : ["المبلغ", dec(t.payment.amount)] as const;
    const html = layout(`TCR ${code}`, `
      <div style="display:flex;align-items:center;gap:12pt;margin-bottom:12pt">${head.logo ? `<img src="${esc(head.logo)}" alt="${esc(head.name)}" style="max-height:60pt;max-width:140pt">` : `<b>${esc(head.name)}</b>`}
        <h1 style="margin:0">ورقة TCR <span class="num">${esc(code)}</span></h1></div>
      <table><tbody>${kv.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join("")}
        ${amount ? `<tr><th>${esc(figure[0])}</th><td><b>${egp(figure[1])}</b></td></tr>` : ""}</tbody></table>
      <table><thead><tr><th>السيلز</th><th>الجهة</th>${split ? "<th>نصيبه</th><th>نسبته</th><th>العمولة</th>" : ""}<th>الإمضاء</th></tr></thead><tbody>
        ${rows.map((r) => { const at = signed.get(r.salesId); return `<tr><td>${esc(people.get(r.salesId)?.name)}</td><td>${r.side === "buyer" ? "Buyer" : "Seller"}</td>${split ? `<td>${egp(r.share)}</td><td><span class="num">${r.schemePercent}%</span></td><td><b>${egp(r.commission)}</b></td>` : ""}<td>${at ? `مضى · <span class="num">${esc(localDate(at))}</span>` : "................."}</td></tr>`; }).join("")}
      </tbody></table>
      <p style="color:#6b7489;font-size:10pt">الـ TCR بتتعمل أوتوماتيك بعد كل تحصيل بكود تسلسلي، لكل سيلز ورقته، ولو اتحصّل باقي المبلغ بعدين بتتعمل TCR تانية لنفس الديل.</p>`);
    return { name: `TCR ${code}.pdf`, html };
  }

  /**
   * «الغي الصفقة» (M-02 2.3 (12) · 9.6): the deal drops out of targets and Transactions (commission.ts OFF_BOOKS) and
   * every entry it posted — Places' revenue and the salespeople's due commission — is reversed. The collected cash
   * stays on the client's account (113…) until finance pays it back or settles it.
   */
  async cancel(me: CurrentUser, id: string, input: CancelDeal) {
    return this.db.$transaction(async (tx) => {
      await this.repo.lock(tx, id); // read the status after the lock: a second cancel waits, then is refused
      const d = await this.repo.detail(this.scope(me), id, tx);
      if (!d) throw new NotFoundException(NO_DEAL);
      const problem = cancelProblem(label(d.status), input.reason);
      if (problem) throw new BadRequestException(problem);
      await this.repo.update(tx, id, { status: "CANCELLED" });
      await this.unitLocks.release(d.unit.id, id, { userId: me.id }, tx); // 2.9: the unit's side is open again; no lock → no-op
      const reversed = await this.ledger.reverse(me, "deal", id, `إلغاء ${d.code} · ${d.company}`, tx);
      for (const p of d.payments) reversed.push(...(await this.ledger.reverse(me, "deal-collection", p.id, `إلغاء ${d.code} · ${d.company}`, tx))); // client 2/12
      // 5.8: the TL's month is worked out again without this deal (it's off the books now); the difference books back
      const payments = await this.repo.payments(tx, id);
      await this.tlDue(tx, me, d.participants.map((p) => p.employee.id), [...new Set(payments.map((p) => p.receivedAt.toISOString().slice(0, 7)))], localDate(new Date()));
      await this.audit.record({ module: "deals", entity: "Deal", entityId: id, action: "cancel", userId: me.id, before: { status: d.status }, after: { status: "CANCELLED", reason: input.reason, reversed } }, tx);
      return { status: "Cancelled" as const, reversed };
    });
  }

  /** 9.12: the client file's own account (the deal itself if its lead has none). */
  private async clientAccount(tx: Prisma.TransactionClient, me: CurrentUser, d: { id: string; company: string }) {
    return this.ledger.partyAccount(me, CLIENTS_PARENT, { type: "client", id: (await this.repo.clientOf(tx, d.id)) ?? d.id, name: d.company }, tx);
  }

  /**
   * M-02 2.1 step 9 · 3.1 (5.4): Manar approves the Seller (the unit's agent) before they count. On a deal already fully
   * collected their commission wasn't posted with the last collection, so it becomes due now; their TL's figure for
   * the months of its collections is worked out again (their share now counts in the team).
   */
  async approveSeller(me: CurrentUser, id: string): Promise<DealDetail> {
    const { code, sellers } = await this.db.$transaction(async (tx) => {
      await this.repo.lock(tx, id); // then read: a collection finishing right now decides whether the seller's commission posts
      const d = await this.repo.detail(this.scope(me), id, tx);
      if (!d) throw new NotFoundException(NO_DEAL);
      const waiting = d.participants.filter((p) => p.side === "SELLER" && !p.approved).map((p) => p.employee);
      const problem = sellerApprovalProblem(label(d.status), waiting.length);
      if (problem) throw new BadRequestException(problem);
      await this.repo.approveSellers(tx, id);
      await this.audit.record({ module: "deals", entity: "Deal", entityId: id, action: "approve-seller", userId: me.id,
        before: { sellersWaiting: waiting.map((s) => s.id) }, after: { sellersApproved: waiting.map((s) => s.id), summary: `${d.code}: منار وافقت على الـ Seller ${waiting.map((s) => s.name).join("، ")}` } }, tx);
      const payments = await this.repo.payments(tx, id);
      const today = localDate(new Date()), ids = waiting.map((s) => s.id);
      if (d.status === "FULLY_COLLECTED") {
        const approved = { ...d, participants: d.participants.map((p) => ({ ...p, approved: true })) };
        await this.commissionsDue(tx, me, d, toMoney(approved, payments), today, ids);
      }
      await this.tlDue(tx, me, ids, [...new Set(payments.map((p) => p.receivedAt.toISOString().slice(0, 7)))], today);
      return { code: d.code, sellers: waiting };
    });
    const userIds = (await this.repo.employeeNames(sellers.map((s) => s.id))).map((e) => e.userId);
    await this.notifications.notify({ event: "deal.seller", userIds, link: link(id), text: `اتسجّلت Seller في الصفقة ${code} بعد موافقة منار` });
    return this.get(me, id);
  }

  /**
   * 5.8 (4 Nov): each TL's commission for a month (TargetsService, the TL report's figure) is a balance on their own
   * account under 21103; whatever changed since it was last posted is booked against «عمولة تيم ليدر» (5305).
   */
  private async tlDue(tx: Prisma.TransactionClient, me: CurrentUser, salesIds: string[], months: string[], date: string) {
    const tls = await this.repo.teamLeaders(salesIds, tx);
    if (!tls.length || !months.length) return;
    const { accounts } = await this.ledger.balances(tx);
    const expense = accounts.find((a) => a.code === TL_COMMISSION_EXPENSE);
    if (!expense) throw new BadRequestException("حساب «عمولة تيم ليدر» مش موجود في الشجرة");
    for (const month of months) {
      for (const tlId of tls) await this.repo.lockKey(tx, `tl-commission:${tlId}:${month}`);
      for (const tl of await this.targets.tlCommissions(tls, month, tx)) {
        const acc = await this.ledger.partyAccount(me, SALES_COMMISSION_PARENT, { type: "sales", id: tl.tlId, name: tl.name }, tx);
        const key = `${tl.tlId}:${month}`;
        const posted = await this.ledger.creditedBy(acc.id, "tl-commission", key, tx);
        // client 2/12: the TL's % is picked on each collection now; the tiers only keep correcting a month they already booked
        if (!posted) continue;
        const lines = tlAdjustment(tl.commission, posted, expense.id, acc.id);
        if (lines) await this.ledger.post(me, { date, nature: "عمولة تيم ليدر مستحقة", source: "tl-commission", sourceId: key, memo: `عمولة ${tl.name} (Team Leader) · ${month} · شريحة تحقيق الفريق`, lines }, tx);
      }
    }
  }

  /** Fully collected (4 Nov): each salesperson's commission (scheme % × share, splitDeal) is due on their own 21103 account. */
  private async commissionsDue(tx: Prisma.TransactionClient, me: CurrentUser, d: DealRecord, money: DealMoney, date: string, only?: string[]) {
    const people = new Map((await this.repo.schemes([...money.buyers, ...money.sellers], tx)).map((e) => [e.id, e]));
    const shares = splitDeal(money, (sid) => Number(people.get(sid)?.commissionPct ?? 0)).filter((s) => s.commission > 0 && (!only || only.includes(s.salesId)));
    if (!shares.length) return;
    const { accounts } = await this.ledger.balances(tx);
    const expense = accounts.find((a) => a.code === SALES_COMMISSION_EXPENSE);
    if (!expense) throw new BadRequestException("حساب «عمولة مبيعات» مش موجود في الشجرة");
    const lines: EntryLine[] = [{ accountId: expense.id, debit: shares.reduce((s, x) => s + x.commission, 0), credit: 0 }];
    for (const s of shares) {
      const acc = await this.ledger.partyAccount(me, SALES_COMMISSION_PARENT, { type: "sales", id: s.salesId, name: people.get(s.salesId)!.name }, tx);
      lines.push({ accountId: acc.id, debit: 0, credit: s.commission });
      await this.repo.freezePct(tx, d.id, s.salesId, s.schemePercent); // Q1: his due follows this entry's %, not a later one
    }
    await this.ledger.post(me, { date, nature: "عمولة مبيعات مستحقة", source: "deal", sourceId: d.id, memo: `عمولة السيلز على ${d.code} · اتحصّلت بالكامل`, lines }, tx);
  }

  /**
   * 5.15 on a deal fully collected before and after: the corrected NET moves each salesperson's commission, which was
   * already due on his 21103 account. Only the difference from what the deal posted there is booked, under the same
   * source, so «كشف عمولة» (worked out from the collections) and his balance agree, and a cancel still reverses it all.
   * Q1: at the % frozen when it was posted; today's scheme only for someone with nothing posted yet.
   */
  private async commissionsCorrected(tx: Prisma.TransactionClient, me: CurrentUser, d: DealRecord, money: DealMoney, date: string, tcr: string) {
    const frozen = new Map((await this.repo.frozenPcts(tx, d.id)).map((p) => [p.employeeId, Number(p.commissionPct)]));
    const people = new Map((await this.repo.schemes([...money.buyers, ...money.sellers], tx)).map((e) => [e.id, e]));
    const shares = splitDeal(money, (sid) => frozen.get(sid) ?? Number(people.get(sid)?.commissionPct ?? 0)).filter((s) => s.commission > 0 || frozen.has(s.salesId));
    if (!shares.length) return;
    const { accounts } = await this.ledger.balances(tx);
    const expense = accounts.find((a) => a.code === SALES_COMMISSION_EXPENSE);
    if (!expense) throw new BadRequestException("حساب «عمولة مبيعات» مش موجود في الشجرة");
    const lines: EntryLine[] = [];
    for (const s of shares) {
      const acc = await this.ledger.partyAccount(me, SALES_COMMISSION_PARENT, { type: "sales", id: s.salesId, name: people.get(s.salesId)!.name }, tx);
      const diff = tlAdjustment(s.commission, await this.ledger.creditedBy(acc.id, "deal", d.id, tx), expense.id, acc.id);
      if (!diff) continue;
      lines.push(...diff);
      if (!frozen.has(s.salesId)) await this.repo.freezePct(tx, d.id, s.salesId, s.schemePercent);
    }
    if (lines.length) await this.ledger.post(me, { date, nature: "عمولة مبيعات مستحقة", source: "deal", sourceId: d.id, memo: `عمولة السيلز على ${d.code} · تعديل تحصيل ${tcr}`, lines }, tx);
  }

  /** What the Office Manager changed before approving, old next to new; amounts as decimal strings, never floats. */
  private async corrections(d: DealRecord, input: ReviewDeal) {
    if (input.buyers && (await this.repo.salespeople(input.buyers)).length !== new Set(input.buyers).size) throw new BadRequestException(NOT_SALES);
    const owner = input.commissionOwner && toDecimal(fromDecimal(input.commissionOwner));
    const client = input.commissionClient && toDecimal(fromDecimal(input.commissionClient));
    const now = { space: d.space, type: d.type, location: d.location, commissionOwner: d.commissionOwner.toFixed(2), commissionClient: d.commissionClient.toFixed(2), buyers: buyersOf(d).map((p) => p.id).sort(), offTarget: d.offTarget };
    // client 14/12: whether it counts in the target is hers to decide (an Alarm deal starts out of it)
    const next = { space: input.space, type: input.type, location: input.location, commissionOwner: owner, commissionClient: client, buyers: input.buyers && [...new Set(input.buyers)].sort(),
      offTarget: input.inTarget === undefined ? undefined : !input.inTarget };
    if (!commissionsValid(fromDecimal(next.commissionOwner ?? now.commissionOwner), fromDecimal(next.commissionClient ?? now.commissionClient))) {
      throw new BadRequestException("العمولة المتوقعة مينفعش تبقى بالسالب");
    }
    return changes(now, next);
  }

  private async announce(d: DealRecord, input: ReviewDeal) {
    const buyers = await this.repo.employeeNames(input.buyers ?? buyersOf(d).map((p) => p.id));
    const userIds = buyers.map((b) => b.userId);
    if (input.decision === "reject") {
      await this.notifications.notify({ event: "deal.rejected", userIds, link: link(d.id), text: `الصفقة ${d.code} اترفضت: ${input.reason}` });
      return;
    }
    const commission = fromDecimal(input.commissionOwner ?? d.commissionOwner.toFixed(2)) + fromDecimal(input.commissionClient ?? d.commissionClient.toFixed(2));
    // M-09: the amount goes only to a Buyer whose deals rules show both expected commissions; the rest hear it without
    const sees = await Promise.all(userIds.map(async (u) => { const h = (await this.grants.currentUser(u)).fields.hidden("deals"); return !h.has("commissionOwner") && !h.has("commissionClient"); }));
    const text = `صفقة اتقفلت ${d.code} · ${d.company}`;
    await this.notifications.notify({ event: "deal.approved", userIds: userIds.filter((_, i) => sees[i]), link: link(d.id), text: `${text} · العمولة ${formatEGP(commission)} · مستنية التحصيل` }); // i18n-part: «صفقة اتقفلت … · العمولة … · مستنية التحصيل»
    const blind = userIds.filter((_, i) => !sees[i]);
    if (blind.length) await this.notifications.notify({ event: "deal.approved", to: [], userIds: blind, link: link(d.id), text: `${text} · مستنية التحصيل` }); // i18n-part: «صفقة اتقفلت … · مستنية التحصيل»
    // M-02 2.1 step 7 · Q26 (4.9): marketing hears of it with the allowed fields only — location, space, company, type, the Buyer
    const space = input.space ?? d.space, type = input.type ?? d.type, location = input.location ?? d.location;
    await this.notifications.notify({ event: "deal.marketing", link: "/marketing?tab=deals",
      text: `Done Deal اتسجّلت في الشيت: ${type} · ${location} · ${space} م · ${d.company} · ${d.lead?.name ?? d.company}` });
  }

  private async names(ids: string[]) {
    return new Map((ids.length ? await this.repo.employeeNames([...new Set(ids)]) : []).map((e) => [e.id, e.name]));
  }
}

/** The deal as commission.ts reads it; the Seller counts once Manar approved them (5.4). */
type Dec = { toFixed(n: number): string };
export function toMoney(d: Omit<DealRowRecord, "payments">, payments: Array<{ side: string; amount: Dec; net?: Dec | null; closes?: boolean; rest?: Dec | null }>): DealMoney {
  const sellers = d.participants.filter((p) => p.side === "SELLER" && p.approved).map((p) => p.employee.id);
  return {
    status: label(d.status), commissionOwner: fromDecimal(d.commissionOwner.toFixed(2)), commissionClient: fromDecimal(d.commissionClient.toFixed(2)),
    payments: payments.map((p): DealPayment => ({ side: p.side as "owner" | "client", amount: dec(p.amount), net: p.net == null ? null : dec(p.net), closes: !!p.closes, rest: p.rest == null ? null : dec(p.rest) })),
    buyers: buyersOf(d).map((p) => p.id), sellers, sellerApproved: true, sellerSide: sideOf(d.sellerSide), targetBase: d.targetBase ? fromDecimal(d.targetBase.toFixed(2)) : null, offTarget: d.offTarget,
  };
}

const sideOf = (s: string | null): SellerSide | null => (s === "company" || s === "outside" ? s : null);
const buyersOf = (d: Pick<DealRowRecord, "participants">) => d.participants.filter((p) => p.side === "BUYER").map((p) => p.employee);

export function toRow(d: DealRowRecord): DealRow {
  return {
    id: d.id, code: d.code, company: d.company, unitCode: d.unit.code, location: d.location, space: d.space, type: d.type as DealType,
    status: label(d.status), commissionOwner: d.commissionOwner.toFixed(2), commissionClient: d.commissionClient.toFixed(2),
    buyers: buyersOf(d), sellers: d.participants.filter((p) => p.side === "SELLER").map((p) => ({ ...p.employee, approved: p.approved })), sellerSide: sideOf(d.sellerSide),
    closedAt: d.closedAt.toISOString(), offTarget: d.offTarget, fromTakenBack: d.fromTakenBack, note: d.note, targetBase: d.targetBase?.toFixed(2) ?? null,
    month: d.payments[0]?.receivedAt.toISOString().slice(0, 7) ?? null, tcrs: d.tcrs.map((t) => tcrCode(t.code)),
    execDueAt: day(d.execDueAt), executedAt: day(d.executedAt), papersOk: d.papersOk, papersNote: d.papersNote,
  };
}

/**
 * A Seller Manar hasn't approved yet (M-02 5.4) is nobody's to see but hers (whoever approves the inventory, who
 * decides on it): the deal shows «مستني منار» without the name until then (client, 11 Nov).
 */
export function waitingSellers<T extends Pick<DealRow, "sellers">>(row: T, me: CurrentUser): T {
  if (me.grants.can("inventory", "approve") || row.sellers.every((s) => s.approved)) return row;
  return { ...row, sellers: row.sellers.map((s) => (s.approved ? s : { id: "", name: "", approved: false })) };
}

/** client 2/12: what was taken off a collection, as stored (decimal strings). */
function paymentMoney(s: CollectionSplit, ops: Piasters) {
  return {
    net: toDecimal(s.net), vat: toDecimal(s.vat), incomeTax: toDecimal(s.incomeTax), invoicePurchase: toDecimal(s.invoicePurchase), externalCommission: toDecimal(s.external),
    opsCommission: toDecimal(ops), officeManagerPct: s.officeManagerPct, officeManager: toDecimal(s.officeManager), tlPct: s.tlPct, tl: toDecimal(s.tl), charityPct: s.charityPct, charity: toDecimal(s.charity),
  };
}

function toDetail(d: DealRecord, reviewedBy: string | null, who: { all: boolean; me: string | null; finance: boolean }): DealDetail {
  const tcrs = d.tcrs.filter((t) => who.all || (t.employeeId ? t.employeeId === who.me : t.signatures.some((s) => s.employeeId === who.me)));
  const person = (id: string) => d.participants.find((x) => x.employee.id === id);
  return {
    ...toRow(d), leadId: d.leadId, leadCode: d.lead?.code ?? null, source: d.source, unitId: d.unit.id,
    reviewNote: d.reviewNote, reviewedBy, reviewedAt: d.reviewedAt?.toISOString() ?? null, createdAt: d.createdAt.toISOString(), noPct: [],
    tcrs: tcrs.map((t): DealTcr => ({
      id: t.id, code: tcrCode(t.code), paymentId: t.payment.id, date: t.payment.receivedAt.toISOString().slice(0, 10), side: t.payment.side as "owner" | "client", amount: t.payment.amount.toFixed(2),
      employee: t.employeeId ? { id: t.employeeId, name: person(t.employeeId)?.employee.name ?? "" } : null,
      share: t.share?.toFixed(2) ?? null, pct: t.pct == null ? null : Number(t.pct), commission: t.commission?.toFixed(2) ?? null,
      edited: t.payment.editedFrom ? { from: t.payment.editedFrom.toFixed(2), reason: t.payment.editReason ?? "" } : null,
      signatures: t.signatures.map((s) => {
        const p = person(s.employeeId);
        return { id: s.employeeId, name: p?.employee.name ?? "", side: p?.side === "SELLER" ? "seller" as const : "buyer" as const, signedAt: s.signedAt?.toISOString() ?? null };
      }),
    })),
    collections: d.payments.map((p): DealCollection => ({
      id: p.id, date: p.receivedAt.toISOString().slice(0, 10), side: p.side as "owner" | "client", amount: p.amount.toFixed(2), closes: p.closes, invoice: (p.invoice as DealCollection["invoice"]) ?? null, rest: p.rest?.toFixed(2) ?? null, restDueOn: day(p.restDueOn),
      // client 2/12: the taxes and the other deductions are finance's; a salesperson sees only his TCR
      money: who.finance && p.net ? {
        net: p.net.toFixed(2), vat: p.vat.toFixed(2), incomeTax: p.incomeTax.toFixed(2), invoicePurchase: p.invoicePurchase.toFixed(2), externalCommission: p.externalCommission.toFixed(2),
        ops: p.opsCommission.toFixed(2), officeManager: p.officeManager.toFixed(2), officeManagerPct: Number(p.officeManagerPct), tl: p.tl.toFixed(2), tlPct: Number(p.tlPct), charity: p.charity.toFixed(2), charityPct: Number(p.charityPct),
      } : null,
    })),
  };
}
