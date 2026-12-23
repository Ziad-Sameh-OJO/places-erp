import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Prisma, PrismaClient } from "@places/db";
import { z } from "zod";
import {
  type CalendarItem, type CollectionReport, type ContractCalendar, type ExpectedInstallment, type ContractDetail, type ContractFilters, type ContractForm, type ContractRow,
  type ContractSummary, type DecideValue, type EditContract, type InstallmentRow, type Paged, type ProposeValue, type RecordPayment,
  type RequestContract, type TerminateContract, type TodayLine, type UploadContract, ContractParty, ContractTerms, requestPlan,
} from "@places/contracts";
import {
  type ContractCurrency, type ContractKind, type ContractStatus, type InstallmentKind, type PlanLine, RENEWAL_WINDOW_DAYS, agingBuckets, atRate,
  daysBetween, endingSoon, fromDecimal, formatEGP, gracePeriod, installmentState, localDate, paymentProblem, renewalOnBoard,
  planValue, renewalBudget, respread, terminationProblem, toDecimal,
} from "@places/domain";
import { PRISMA } from "../../core/database/database.module";
import { AuditService } from "../../core/audit/audit.service";
import { FilesService } from "../../core/files/files.service";
import type { CurrentUser } from "../../core/auth/current-user.decorator";
import { ownedBy } from "../../core/authz/scope";
import { DealsService } from "../deals/deals.service";
import { DocumentsSetupService } from "../settings/documents-setup.service";
import { UnitsService } from "../inventory/units.service";
import { NotificationsService } from "../../core/notifications/notifications.service";
import { type ContractRecord, ContractsRepository, type PaymentRecord } from "./contracts.repository";

const NO_CONTRACT = "العقد ده مش موجود";
const FILE_ENTITY = "Contract";
const PDF = "application/pdf";
/** M-09: a field the person may only read (or not see) can't be written through its own endpoint. */
const LOCKED = "الحقل ده مقفول عليك";
/** ACTIVE ↔ «Active»: the API speaks the statuses as the screens show them. */
const label = (s: string) => (s[0] + s.slice(1).toLowerCase()) as ContractStatus;
const day = (d: Date) => d.toISOString().slice(0, 10);
/** A request's attachments (client 29/11: السجل التجاري، بطاقة الممثل، عقد الملكية…), apart from the contract PDF. */
const ATTACHMENTS = "ContractAttachment";
const Parties = z.object({ first: ContractParty.optional(), second: ContractParty.optional() }).catch({});
const KIND: Record<ContractKind, string> = { rent: "إيجار", sale: "بيع" };
/** One contract per deal (M-11 2.1 step 1). */
const HAS_CONTRACT = "الصفقة دي ليها عقد بالفعل";
/** The unique dealId (P2002) caught what the check before the transaction let through (a double submit): the same 409, not a 500. */
const oneContract = (e: unknown): never => {
  if ((e as { code?: unknown } | null)?.code === "P2002") throw new ConflictException(HAS_CONTRACT);
  throw e;
};

/**
 * M-11 · a Done Deal's contract and its installment table (2.1 steps 1–2). Recording payments, receipts and the
 * renewal / overdue alerts come with their own tasks (6.3, T-21).
 */
@Injectable()
export class ContractsService {
  constructor(
    @Inject(PRISMA) private readonly db: PrismaClient,
    private readonly repo: ContractsRepository,
    private readonly audit: AuditService,
    private readonly files: FilesService,
    private readonly deals: DealsService,
    private readonly docs: DocumentsSetupService,
    private readonly units: UnitsService,
    private readonly notifications: NotificationsService,
  ) {}

  /** M-11 4.1: a salesperson sees the contracts of their own deals («عقود عملاءه»), Finance and management all. */
  private scope(me: CurrentUser): Prisma.ContractWhereInput {
    const own = ownedBy(me, "employeeId");
    return Object.keys(own).length ? { deal: { participants: { some: own } } } : {};
  }

  async list(me: CurrentUser, f: ContractFilters, now = new Date()): Promise<Paged<ContractRow>> {
    const today = localDate(now);
    // a sale doesn't end to be renewed (client 29/11: no renewal alerts on a sale)
    const ending: Prisma.ContractWhereInput = f.ending ? { status: "ACTIVE", kind: "rent", endsOn: { gte: new Date(today), lte: new Date(addDays(today, RENEWAL_WINDOW_DAYS)) } } : {};
    const [rows, total] = await this.repo.list(this.scope(me), f, { ...(f.status ? { status: f.status.toUpperCase() as never } : {}), ...(f.kind ? { kind: f.kind } : {}), ...ending });
    const hidden = me.fields.hidden("contracts");
    return { items: rows.filter(hasDeal).map((r) => hideRow(toRow(r, today), hidden)), total, page: f.page, pageSize: f.pageSize };
  }

  /** 0.18 · demo home.js «عقد … بينتهي قريب · فرصة تجديد»: my scope's Active contracts ending within 30 days. */
  async today(me: CurrentUser, now = new Date()): Promise<TodayLine[]> {
    const { items } = await this.list(me, { ending: true, page: 1, pageSize: 100 }, now);
    return items.filter((c) => renewalOnBoard(c.daysLeft)).map((c) => ({ kind: "contractEnding", tone: "warn", id: c.id, values: { client: c.client, unit: c.unitCode, end: c.endsOn } }));
  }

  async get(me: CurrentUser, id: string, now = new Date()): Promise<ContractDetail> {
    const c = await this.repo.detail(this.scope(me), id);
    if (!c) throw new NotFoundException(NO_CONTRACT);
    const today = localDate(now);
    const [pendingBy, requestedBy, attachments] = await Promise.all([
      c.pendingById ? this.repo.userName(c.pendingById) : null, this.repo.userName(c.createdById), this.files.of(ATTACHMENTS, c.id),
    ]);
    const terms = c.terms ? ContractTerms.parse(c.terms) : null;
    const parties = Parties.parse(c.parties ?? {});
    const installments = c.status === "REQUESTED" ? preview(terms, today) : c.installments.map((i, k): InstallmentRow => {
      const amount = fromDecimal(i.amount.toFixed(2)), paid = fromDecimal(i.paid.toFixed(2));
      return {
        id: i.id, dueOn: day(i.dueOn), amount: toDecimal(amount), paid: toDecimal(paid), state: installmentState({ dueOn: day(i.dueOn), amount, paid }, today),
        kind: i.kind as InstallmentKind,
        payments: i.payments.map((p, n) => ({ id: p.id, amount: p.amount.toFixed(2), paidOn: day(p.paidOn), receiptNo: receiptNo(c.code, k, n), rate: p.rate?.toString() ?? null, amountEgp: p.amountEgp?.toFixed(2) ?? null })),
      };
    });
    return hideDetail({
      ...toRow(c, today), createdAt: c.createdAt.toISOString(),
      endedOn: c.endedOn ? day(c.endedOn) : null, endReason: c.endReason, penalty: c.penalty?.toFixed(2) ?? null,
      pending: c.pendingValue && c.pendingAt ? { value: c.pendingValue.toFixed(2), reason: c.pendingReason ?? "", by: pendingBy, at: c.pendingAt.toISOString(), mine: c.pendingById === me.id } : null,
      nextYearValue: toDecimal(renewalBudget({ value: fromDecimal(c.value.toFixed(2)), escalation: Number(c.escalation), terms: c.terms })),
      file: c.fileId ? await this.repo.file(c.fileId).then((f) => f && { id: f.id, name: f.name }) : null,
      installments,
      language: c.language, signedOn: c.signedOn ? day(c.signedOn) : null, address: c.address, space: c.space ? Number(c.space) : null,
      first: parties.first ?? {}, second: parties.second ?? {}, terms,
      grace: terms?.kind === "rent" ? gracePeriod(terms.signedOn, terms.startsOn) : null,
      deposit: toDecimal(installments.filter((i) => i.kind === "deposit").reduce((s, i) => s + fromDecimal(i.amount), 0)),
      attachments: attachments.map((f) => ({ id: f.id, name: f.name, mime: f.mime })),
      requestedBy, activatedAt: c.activatedAt?.toISOString() ?? null,
    }, me.fields.hidden("contracts"), today);
  }

  /** The demo's tiles (active · ending · late installments · collected), the renewals card and the Aging (M-11 5.1 · 6.1). */
  async summary(me: CurrentUser, now = new Date()): Promise<ContractSummary> {
    const today = localDate(now);
    const all = (await this.repo.forSummary(this.scope(me))).filter(hasDeal);
    const rows = all.map((c) => toRow(c, today));
    const renewals = rows.filter((r) => r.endingSoon).sort((a, b) => a.daysLeft - b.daysLeft);
    const h = me.fields.hidden("contracts"); // M-09: the tiles and the Aging are made of the installments and the payments
    // client 29/11: dollars are never added to pounds — the dollar contracts' money is its own line
    const egp = money(all.filter((c) => c.currency !== "USD"), today), usd = money(all.filter((c) => c.currency === "USD"), today);
    return {
      active: rows.filter((r) => r.status === "Active").length, endingSoon: renewals.length,
      late: h.has("late") ? { count: 0, amount: "" } : { count: egp.late.count + usd.late.count, amount: egp.late.amount },
      paid: h.has("paid") ? "" : egp.paid,
      aging: h.has("aging") ? ["", "", "", ""] : egp.aging,
      usd: usd.any ? { late: h.has("late") ? "" : usd.late.amount, paid: h.has("paid") ? "" : usd.paid, aging: h.has("aging") ? ["", "", "", ""] : usd.aging } : null,
      renewals: renewals.slice(0, 10).map((r) => hideRow(r, h)),
    };
  }

  /** M-11 5.3: the month's installments (with their state) and contract ends, by day. */
  async calendar(me: CurrentUser, month: string, now = new Date()): Promise<ContractCalendar> {
    const today = localDate(now);
    const from = new Date(`${month}-01T00:00:00Z`), to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 0));
    const [installments, ends] = await this.repo.month(this.scope(me), from, to);
    const byDay: Record<string, CalendarItem[]> = {};
    const add = (d: Date, item: CalendarItem) => (byDay[day(d)] ??= []).push(item);
    // M-09: the installments are the table's: without it the calendar has the contracts' ends only
    const paidHidden = me.fields.hidden("contracts").has("paid");
    for (const i of me.fields.hidden("contracts").has("installments") ? [] : installments) {
      const amount = fromDecimal(i.amount.toFixed(2)), paid = fromDecimal(i.paid.toFixed(2));
      add(i.dueOn, { contractId: i.contract.id, code: i.contract.code, client: i.contract.deal.company, kind: "installment", amount: toDecimal(amount), currency: i.contract.currency as ContractCurrency,
        state: installmentState({ dueOn: day(i.dueOn), amount, paid: paidHidden ? 0 : paid }, today) }); // a hidden «المدفوع» shows no paid / partial
    }
    for (const c of ends) add(c.endsOn, { contractId: c.id, code: c.code, client: c.deal.company, kind: "end", amount: null, currency: c.currency as ContractCurrency, state: null });
    return { month, byDay };
  }

  /**
   * The owners' dashboard (client 29/11): the installments due between two Cairo days (both included) that aren't paid
   * in full, with what's left on each. Empty when the installments are hidden from the person (M-09).
   */
  async expected(me: CurrentUser, from: string, to: string, now = new Date()): Promise<ExpectedInstallment[]> {
    const h = me.fields.hidden("contracts");
    if (h.has("installments")) return [];
    const today = localDate(now), [installments] = await this.repo.month(this.scope(me), new Date(`${from}T00:00:00Z`), new Date(`${to}T00:00:00Z`));
    return installments.flatMap((i) => {
      const amount = fromDecimal(i.amount.toFixed(2)), paid = h.has("paid") ? 0 : fromDecimal(i.paid.toFixed(2));
      const state = installmentState({ dueOn: day(i.dueOn), amount, paid }, today);
      return state === "paid" ? [] : [{ contractId: i.contract.id, code: i.contract.code, client: i.contract.deal.company, amount: toDecimal(amount - paid), currency: i.contract.currency as ContractCurrency, dueOn: day(i.dueOn), state }];
    });
  }

  /**
   * M-11 2.1 step 4 · 4.1: Finance records what the client paid on an installment — all of it or part (2.3 Partially
   * Paid). The payment and the installment's new total are saved and audited together.
   * Not posted to the journal: whether a tenant's installment is Places' money is still open (M-11 7.2).
   */
  async pay(me: CurrentUser, installmentId: string, input: RecordPayment, now = new Date()): Promise<ContractDetail> {
    if (me.fields.fixed("contracts").has("paid")) throw new ForbiddenException(LOCKED);
    const today = localDate(now), paidOn = input.paidOn ?? today, amount = fromDecimal(input.amount);
    const contractId = await this.db.$transaction(async (tx) => {
      const i = await this.repo.installment(tx, this.scope(me), installmentId);
      if (!i) throw new NotFoundException("القسط ده مش موجود");
      const before = fromDecimal(i.paid.toFixed(2));
      const problem = paymentProblem(amount, fromDecimal(i.amount.toFixed(2)) - before, paidOn, today) ?? rateProblem(i.contract.currency, input.rate);
      if (problem) throw new BadRequestException(problem);
      if (!(await this.repo.setPaid(tx, i.id, i.paid, toDecimal(before + amount))).count) throw new ConflictException("القسط اتعدّل دلوقتي، جرّب تاني");
      // client 29/11: a dollar installment is paid in pounds at the rate entered that day; both are kept
      const egp = input.rate ? { rate: input.rate, amountEgp: toDecimal(atRate(amount, input.rate)) } : {};
      const p = await this.repo.addPayment(tx, { installmentId: i.id, amount: toDecimal(amount), paidOn: new Date(paidOn), createdById: me.id, ...egp });
      await this.audit.record({ module: "contracts", entity: "InstallmentPayment", entityId: p.id, action: "create", userId: me.id,
        before: { installmentId: i.id, paid: toDecimal(before) }, after: { installmentId: i.id, amount: toDecimal(amount), paidOn, paid: toDecimal(before + amount), ...egp } }, tx);
      return i.contractId;
    });
    return this.get(me, contractId, now);
  }

  /** «تقرير التحصيل» (M-11 6.1): the month's due vs collected, every payment with its receipt, and the Aging now. */
  async collections(me: CurrentUser, month: string, now = new Date(), days?: { from: string; to: string }): Promise<CollectionReport> {
    // `days`: the owners' dashboard's period instead of the month (client 29/11: «اتحصّل» follows the filter)
    const from = new Date(`${days?.from ?? `${month}-01`}T00:00:00Z`), to = days ? new Date(`${days.to}T00:00:00Z`) : new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 0));
    const [[found, due, dueUsd], { aging }] = await Promise.all([this.repo.collections(this.scope(me), from, to), this.summary(me, now)]);
    // relations are read in separate queries: a row removed in between comes back without its contract or deal
    const payments = found.filter((p) => (p.installment as { contract: { deal: { unit: unknown } | null } | null } | null)?.contract?.deal?.unit);
    const h = me.fields.hidden("contracts"); // M-09: what fell due is the installments', what came in the payments'
    const sum = (a: { _sum: { amount: Prisma.Decimal | null } }) => (h.has("installments") ? "" : toDecimal(fromDecimal((a._sum.amount ?? 0).toFixed(2))));
    return {
      // client 29/11: what fell due in pounds and in dollars apart, never added together
      month, due: sum(due), dueUsd: sum(dueUsd), aging,
      // what came in, in pounds: a dollar payment at its day's rate (client 29/11)
      collected: h.has("collected") ? "" : toDecimal(payments.reduce((s, p) => s + fromDecimal(inPounds(p)), 0)),
      items: (h.has("payments") ? [] : payments).map((p) => ({
        paymentId: p.id, contractId: p.installment.contract.id, code: p.installment.contract.code, client: p.installment.contract.deal.company,
        unitCode: p.installment.contract.deal.unit.code, dueOn: day(p.installment.dueOn), paidOn: day(p.paidOn), amount: p.amount.toFixed(2),
        currency: p.installment.contract.currency as ContractCurrency, amountEgp: inPounds(p), receiptNo: paymentReceiptNo(p),
      })),
    };
  }

  /** 6.7: a payment's receipt from the 12.12 template (the entity's logo; the stamp and signature come when printed), for whoever sees the contract. */
  async receipt(me: CurrentUser, paymentId: string) {
    if (me.fields.hidden("contracts").has("payments")) throw new ForbiddenException(LOCKED);
    const p = await this.repo.payment(this.scope(me), paymentId);
    if (!p) throw new NotFoundException("الدفعة دي مش موجودة");
    const c = p.installment.contract, no = paymentReceiptNo(p);
    // shortcut: printed under the first entity (places); move to the contract's own once contracts carry one (open question)
    const [entity] = await this.docs.entities();
    const { title, html } = await this.docs.render("installment", {
      no, date: day(p.paidOn), entityId: entity?.id ?? "", company: c.deal.company, unit: c.deal.unit.code, unitInfo: c.deal.location,
      amount: inPounds(p), kind: "", claimNo: "", contractNo: c.code,
      installment: `القسط ${c.installments.findIndex((x) => x.id === p.installment.id) + 1} من ${c.installments.length}`,
    });
    return { name: `${title} ${no}.pdf`, html };
  }

  async form(me: CurrentUser): Promise<ContractForm> {
    return { deals: await this.deals.contractable(me) };
  }

  /**
   * M-11 2.3 · 6.2: early termination — the reason and the penalty are recorded and the unit is open again in the
   * inventory (UnitsService.release, 2.9), in the same transaction.
   */
  async terminate(me: CurrentUser, id: string, input: TerminateContract): Promise<ContractDetail> {
    // M-09: a penalty the person may not set stays empty (0)
    const penalty = me.fields.fixed("contracts").has("penalty") ? 0 : fromDecimal(input.penalty);
    await this.db.$transaction(async (tx) => {
      const c = await this.load(me, id, tx); // read inside: a second «فسخ» at the same time sees the first
      const problem = terminationProblem(label(c.status), input.reason, penalty);
      if (problem) throw new BadRequestException(problem);
      const data = { status: "TERMINATED" as const, endedOn: new Date(localDate(new Date())), endReason: input.reason, penalty: toDecimal(penalty),
        pendingValue: null, pendingReason: null, pendingById: null, pendingAt: null }; // a value request dies with the contract
      await this.repo.update(tx, id, data);
      await this.units.release(c.deal.unit.id, c.deal.id, { userId: me.id }, tx);
      await this.audit.record({ module: "contracts", entity: "Contract", entityId: id, action: "terminate", userId: me.id,
        before: { status: c.status }, after: { status: data.status, reason: input.reason, penalty: data.penalty } }, tx);
    });
    return this.get(me, id);
  }

  /** M-11 2.2: a change of value after signing waits for management; the contract keeps its value meanwhile. */
  async proposeValue(me: CurrentUser, id: string, input: ProposeValue): Promise<ContractDetail> {
    if (me.fields.fixed("contracts").has("value")) throw new ForbiddenException(LOCKED);
    const c = await this.load(me, id);
    if (c.status !== "ACTIVE") throw new BadRequestException("العقد ده مش شغال");
    if (c.pendingValue) throw new ConflictException("فيه طلب تغيير قيمة مستني"); // a second request would silently replace the first
    const value = toDecimal(fromDecimal(input.value));
    if (value === c.value.toFixed(2)) throw new BadRequestException("دي نفس قيمة العقد");
    await this.db.$transaction(async (tx) => {
      await this.repo.update(tx, id, { pendingValue: value, pendingReason: input.reason, pendingById: me.id, pendingAt: new Date() });
      await this.audit.record({ module: "contracts", entity: "Contract", entityId: id, action: "value-request", userId: me.id, after: { value, reason: input.reason } }, tx);
    });
    await this.notifications.notify({ event: "contract.value", link: `/contracts?open=${id}`,
      text: `طلب تغيير قيمة العقد ${c.code} (${c.deal.company}) من ${formatEGP(fromDecimal(c.value.toFixed(2)))} لـ ${formatEGP(fromDecimal(value))} · ${input.reason}` });
    return this.get(me, id);
  }

  /**
   * Management decides (M-11 2.2), never the one who asked. Approved: the value changes and what is still to pay is
   * spread again over the installments not paid yet (domain respread); old and new values are audited.
   */
  async decideValue(me: CurrentUser, id: string, input: DecideValue): Promise<ContractDetail> {
    if (me.fields.fixed("contracts").has("value")) throw new ForbiddenException(LOCKED);
    const clear = { pendingValue: null, pendingReason: null, pendingById: null, pendingAt: null };
    await this.db.$transaction(async (tx) => {
      const c = await this.load(me, id, tx); // read inside: a payment recorded right now must count in the respread
      if (!c.pendingValue) throw new BadRequestException("مفيش طلب تغيير قيمة على العقد ده");
      if (c.status !== "ACTIVE") throw new BadRequestException("العقد ده مش شغال"); // an ended or terminated contract keeps its value
      if (c.pendingById === me.id) throw new ForbiddenException("الموافقة لحد غير اللي طلب التغيير");
      const rent = c.installments.filter((i) => i.kind !== "deposit"); // the deposit is held, not part of the value (client 29/11)
      const lines = rent.map((i) => ({ amount: fromDecimal(i.amount.toFixed(2)), paid: fromDecimal(i.paid.toFixed(2)) }));
      const spread = input.decision === "approve" ? respread(lines, fromDecimal(c.pendingValue.toFixed(2))) : null;
      if (spread && "problem" in spread) throw new BadRequestException(spread.problem);
      if (spread && "amounts" in spread) {
        await this.repo.update(tx, id, { value: c.pendingValue!.toFixed(2), ...clear });
        for (const [k, i] of rent.entries()) {
          const amount = toDecimal(spread.amounts[k]!);
          if (amount !== i.amount.toFixed(2)) await this.repo.setInstallmentAmount(tx, i.id, amount);
        }
      } else await this.repo.update(tx, id, clear);
      await this.audit.record({ module: "contracts", entity: "Contract", entityId: id, action: input.decision === "approve" ? "value" : "value-refused", userId: me.id,
        before: { value: c.value.toFixed(2), installments: rent.map((i) => i.amount.toFixed(2)) },
        after: spread && "amounts" in spread ? { value: c.pendingValue!.toFixed(2), installments: spread.amounts.map(toDecimal) } : { refused: c.pendingValue!.toFixed(2) } }, tx);
    });
    return this.get(me, id);
  }

  private async load(me: CurrentUser, id: string, tx?: Prisma.TransactionClient) {
    const c = await this.repo.detail(this.scope(me), id, tx);
    if (!c) throw new NotFoundException(NO_CONTRACT);
    return c;
  }

  /** The signed PDF: whoever may see the contract. */
  async fileUrl(me: CurrentUser, id: string) {
    const c = await this.repo.detail(this.scope(me), id);
    if (!c?.fileId || me.fields.hidden("contracts").has("file")) throw new NotFoundException(NO_CONTRACT);
    return this.files.downloadUrl(c.fileId);
  }

  /** A request's attachment: whoever may see the contract. */
  async attachmentUrl(me: CurrentUser, id: string, fileId: string) {
    await this.load(me, id);
    if (!(await this.files.of(ATTACHMENTS, id)).some((f) => f.id === fileId)) throw new NotFoundException("الملف مش موجود");
    return this.files.downloadUrl(fileId);
  }

  /** The request's table and its first and last day, or 400 with what's wrong (Arabic). */
  private planOf(terms: ContractTerms) {
    const made = requestPlan(terms);
    if ("problem" in made) throw new BadRequestException(made.problem);
    return made;
  }

  /**
   * «عقد جديد» (client 29/11 — replaces uploading it, M-11 2.1 step 1): the salesperson asks for the contract of an
   * approved deal of theirs (one per deal): rent or sale, the language, the data and attachments. Operations is told;
   * the table is built when they upload the written contract.
   */
  async request(me: CurrentUser, input: RequestContract): Promise<ContractDetail> {
    // M-09: the value and the table make the contract, so a person who may not set them can't ask for one
    const fixed = me.fields.fixed("contracts");
    if (["value", "installments"].some((k) => fixed.has(k))) throw new ForbiddenException(LOCKED);
    const deal = await this.deals.forContract(me, input.dealId);
    if (!deal) throw new NotFoundException("الصفقة دي مش موجودة أو لسه ماتوافقش عليها");
    if (await this.repo.existsForDeal(deal.id)) throw new ConflictException(HAS_CONTRACT);
    const made = this.planOf(input.terms);

    const created = await this.db.$transaction(async (tx) => {
      const [{ n }] = (await this.repo.nextCode(tx)) as [{ n: bigint }];
      const data = { code: `C-${n}`, dealId: deal.id, status: "REQUESTED" as const, ...requestData(input, made), createdById: me.id };
      const c = await this.repo.create(tx, data).catch(oneContract);
      await this.files.attach(me, input.attachments ?? [], ATTACHMENTS, c.id, tx);
      await this.audit.record({ module: "contracts", entity: "Contract", entityId: c.id, action: "request", userId: me.id,
        after: { ...data, attachments: input.attachments ?? [] } }, tx);
      return c;
    });
    await this.notifications.notify({ event: "contract.request", link: `/contracts?open=${created.id}`,
      text: `طلب عقد جديد على الصفقة ${deal.code} (${deal.company}) · ${KIND[input.terms.kind]} · ${created.code}` });
    return this.get(me, created.id);
  }

  /**
   * Fixing the data (client 29/11: «عشان ما يجيش بعد كده … يقول لا احنا عدّينا الحتة دي»): the requester while it's a
   * request; Operations / the Office Manager also after the upload — but then the money (terms, currency) stays with
   * «تغيير قيمة العقد» and management's approval (M-11 2.2). Audited with what it was.
   */
  async edit(me: CurrentUser, id: string, input: EditContract, by: "requester" | "operations"): Promise<ContractDetail> {
    await this.db.$transaction(async (tx) => {
      const c = await this.load(me, id, tx);
      const requested = c.status === "REQUESTED";
      if (!requested && (by === "requester" || c.status !== "ACTIVE")) throw new BadRequestException(by === "requester" ? "العقد اترفع خلاص، التعديل من الأوبريشن" : "العقد ده مش شغال");
      const stored = c.terms ? ContractTerms.parse(c.terms) : null;
      const terms = input.terms ?? stored;
      if (!requested && (JSON.stringify(terms) !== JSON.stringify(stored) || (input.currency && input.currency !== c.currency))) {
        throw new BadRequestException("تعديل الفلوس بعد رفع العقد بيروح للإدارة من «تغيير قيمة العقد»");
      }
      const parties = Parties.parse(c.parties ?? {});
      const data = requested && terms
        ? requestData({ ...input, terms, currency: input.currency ?? (c.currency as ContractCurrency), first: input.first ?? parties.first, second: input.second ?? parties.second }, this.planOf(terms))
        : { language: input.language, address: input.address ?? null, space: input.space ?? null, parties: { first: input.first ?? parties.first ?? {}, second: input.second ?? parties.second ?? {} } };
      await this.repo.update(tx, id, data);
      await this.files.attach(me, input.attachments ?? [], ATTACHMENTS, id, tx);
      await this.audit.record({ module: "contracts", entity: "Contract", entityId: id, action: "update", userId: me.id,
        before: { language: c.language, currency: c.currency, address: c.address, space: c.space?.toString() ?? null, parties: c.parties ?? null, terms: stored, value: c.value.toFixed(2) },
        after: { ...data, attachments: input.attachments ?? [] } }, tx);
    });
    return this.get(me, id);
  }

  /**
   * «ارفع العقد» (client 29/11): Operations uploads the contract they wrote; it becomes active with the table its
   * request makes, and goes back to the salesperson. A renewal lead's deal renews the old contract (M-11 3.3).
   */
  async upload(me: CurrentUser, id: string, input: UploadContract): Promise<ContractDetail> {
    if (me.fields.fixed("contracts").has("file")) throw new ForbiddenException(LOCKED);
    const file = await this.repo.file(input.fileId);
    if (file?.mime !== PDF) throw new BadRequestException("ملف العقد لازم يبقى PDF");
    const c = await this.db.$transaction((tx) => this.activate(tx, me, id, input.fileId));
    await this.notifications.notify({ event: "contract.uploaded", link: `/contracts?open=${id}`, userIds: [c.createdById],
      text: `العقد بتاع ${c.deal.code} (${c.deal.company}) اترفع · ${c.code}` });
    return this.get(me, id);
  }

  /**
   * «المستندات» (client 2/12: «عقد جديد» moved there): a contract type asked for with a Done Deal linked is made when
   * its preparer uploads the written PDF — #640's request and upload in one transaction, so it's active at once with its
   * table, its renewal and its collections. The requester was checked when he asked; the request's attachments move to
   * the contract. Returns the contract's id. `outer`: the request's own transaction (its «ready» claim), so the claim and
   * the contract are saved or refused together.
   */
  async fromDocument(me: CurrentUser, input: RequestContract & { requestedById: string; fileId: string; from: { entity: string; entityId: string } }, outer?: Prisma.TransactionClient): Promise<string> {
    if (me.fields.fixed("contracts").has("file")) throw new ForbiddenException(LOCKED);
    const file = await this.repo.file(input.fileId);
    if (file?.mime !== PDF) throw new BadRequestException("ملف العقد لازم يبقى PDF");
    const deal = await this.deals.forContract(me, input.dealId);
    if (!deal) throw new NotFoundException("الصفقة دي مش موجودة أو لسه ماتوافقش عليها");
    if (await this.repo.existsForDeal(deal.id)) throw new ConflictException(HAS_CONTRACT);
    const made = this.planOf(input.terms);
    const inTx = <T>(run: (tx: Prisma.TransactionClient) => Promise<T>) => (outer ? run(outer) : this.db.$transaction(run));
    return inTx(async (tx) => {
      const [{ n }] = (await this.repo.nextCode(tx)) as [{ n: bigint }];
      const data = { code: `C-${n}`, dealId: deal.id, status: "REQUESTED" as const, ...requestData(input, made), createdById: input.requestedById };
      const c = await this.repo.create(tx, data).catch(oneContract);
      await this.files.move(input.from, { entity: ATTACHMENTS, entityId: c.id }, tx);
      await this.audit.record({ module: "contracts", entity: "Contract", entityId: c.id, action: "request", userId: input.requestedById, after: { ...data, from: input.from.entityId } }, tx);
      await this.activate(tx, me, c.id, input.fileId);
      return c.id;
    });
  }

  /**
   * «ارفع العقد» (client 29/11): the contract Operations wrote; it becomes active with the table its request makes. A
   * renewal lead's deal renews the old contract (M-11 3.3). Inside the caller's transaction.
   */
  private async activate(tx: Prisma.TransactionClient, me: CurrentUser, id: string, fileId: string) {
    const c = await this.load(me, id, tx);
    if (c.status !== "REQUESTED" || !c.terms) throw new ConflictException("العقد ده اترفع بالفعل");
    const { plan, startsOn, endsOn } = this.planOf(ContractTerms.parse(c.terms));
    const value = toDecimal(planValue(plan));
    if (!(await this.repo.activate(tx, id, { fileId, activatedAt: new Date(), startsOn: new Date(startsOn), endsOn: new Date(endsOn), value })).count) {
      throw new ConflictException("العقد ده اترفع بالفعل");
    }
    await this.repo.addInstallments(tx, plan.map((x) => ({ contractId: id, dueOn: new Date(x.dueOn), amount: toDecimal(x.amount), kind: x.kind })));
    await this.files.attach(me, [fileId], FILE_ENTITY, id, tx);
    await this.audit.record({ module: "contracts", entity: "Contract", entityId: id, action: "upload", userId: me.id, before: { status: c.status },
      after: { status: "ACTIVE", fileId, value, installments: plan.map((x) => ({ dueOn: x.dueOn, amount: toDecimal(x.amount), kind: x.kind })) } }, tx);
    // M-11 3.3 «اتجدد: اتعمل عقد جديد»: the deal came from the renewal lead an old contract's alert opened (7.1), so
    // that contract is renewed — out of «تجديدات قريبة», no more renewal alerts, and it doesn't «خلص» by itself
    const old = c.deal.leadId ? await this.repo.renewedBy(tx, c.deal.leadId) : null;
    if (old) {
      await this.repo.update(tx, old.id, { status: "RENEWED" });
      await this.audit.record({ module: "contracts", entity: "Contract", entityId: old.id, action: "renewed", userId: me.id,
        before: { status: "ACTIVE" }, after: { status: "RENEWED", by: c.code } }, tx);
    }
    return c;
  }
}

/** C-501-1 = the first payment on installment 1 of C-501 (the demo's number); a second payment on it is C-501-1/2. */
const receiptNo = (code: string, k: number, n: number) => `${code}-${k + 1}${n ? `/${n + 1}` : ""}`;
const paymentReceiptNo = (p: PaymentRecord) =>
  receiptNo(p.installment.contract.code, p.installment.contract.installments.findIndex((x) => x.id === p.installment.id), p.installment.payments.findIndex((x) => x.id === p.id));

/**
 * M-09 field permissions: a hidden field's value never leaves the API — blank in the row (its kind kept, so the screens
 * show «—»). The code, the parties, the unit and the dates are the contract's identity and always stay.
 */
function hideRow<T extends ContractRow>(r: T, h: ReadonlySet<string>): T {
  if (!h.size) return r;
  return { ...r, value: h.has("value") ? "" : r.value, escalation: h.has("escalation") ? 0 : r.escalation, paid: h.has("paid") ? "" : r.paid };
}

function hideDetail(d: ContractDetail, h: ReadonlySet<string>, today: string): ContractDetail {
  if (!h.size) return d;
  return {
    ...hideRow(d, h),
    nextYearValue: h.has("nextYearValue") ? "" : d.nextYearValue, pending: h.has("pending") ? null : d.pending,
    file: h.has("file") ? null : d.file, penalty: h.has("penalty") ? null : d.penalty,
    // the request's numbers are the value's and the table's
    terms: h.has("value") || h.has("installments") ? null : d.terms, deposit: h.has("installments") ? "" : d.deposit,
    installments: h.has("installments") ? [] : h.has("paid")
      // «اتدفع» / «جزء» would tell what was collected: by its date alone
      ? d.installments.map((i) => ({ ...i, paid: "", payments: [], state: installmentState({ dueOn: i.dueOn, amount: fromDecimal(i.amount), paid: 0 }, today) })) : d.installments,
  };
}

/** The columns a request sets from its data and the table it makes (the value is the rent / price, never the deposit). */
function requestData(input: Omit<RequestContract, "dealId">, made: { plan: PlanLine[]; startsOn: string; endsOn: string }) {
  return {
    kind: input.terms.kind, language: input.language, currency: input.currency, signedOn: new Date(input.terms.signedOn),
    startsOn: new Date(made.startsOn), endsOn: new Date(made.endsOn), value: toDecimal(planValue(made.plan)), escalation: 0,
    terms: input.terms as Prisma.InputJsonValue, parties: { first: input.first ?? {}, second: input.second ?? {} } as Prisma.InputJsonValue,
    address: input.address ?? null, space: input.space ?? null,
  };
}

/** On a request the table is what the upload will make: the preview, nothing paid. */
function preview(terms: ContractTerms | null, today: string): InstallmentRow[] {
  const made = terms ? requestPlan(terms) : null;
  if (!made || "problem" in made) return [];
  return made.plan.map((l) => ({ id: "", dueOn: l.dueOn, amount: toDecimal(l.amount), paid: "0.00", kind: l.kind, payments: [], state: installmentState({ ...l, paid: 0 }, today) }));
}

/** What a payment brought in, in pounds: a dollar one at its day's rate (client 29/11). */
const inPounds = (p: { amount: Prisma.Decimal; amountEgp: Prisma.Decimal | null }) => (p.amountEgp ?? p.amount).toFixed(2);

/** client 29/11: a dollar installment needs the day's rate; a pound one has none. */
function rateProblem(currency: string, rate: string | undefined): string | null {
  if (currency === "USD") return rate && Number(rate) > 0 ? null : "اكتب سعر الدولار النهارده";
  return rate ? "العقد ده بالجنيه، مفيش سعر صرف" : null;
}

/** The tiles' money of some contracts (all in one currency): late installments, collected (not the deposit), the Aging. */
function money(cs: ContractRecord[], today: string) {
  // M-11 3.2 «المتأخرات = الأقساط اللي ميعادها عدّى − المحصّل»: an ended or terminated contract still owes its arrears
  const lines = cs.flatMap((c) => c.installments.map((i) => ({ dueOn: day(i.dueOn), amount: fromDecimal(i.amount.toFixed(2)), paid: fromDecimal(i.paid.toFixed(2)) })));
  const late = lines.filter((l) => l.paid < l.amount && l.dueOn < today);
  return {
    any: cs.length > 0,
    late: { count: late.length, amount: toDecimal(late.reduce((s, l) => s + l.amount - l.paid, 0)) },
    paid: toDecimal(cs.reduce((s, c) => s + fromDecimal(toRow(c, today).paid), 0)),
    aging: agingBuckets(lines, today).map(toDecimal) as ContractSummary["aging"],
  };
}

const addDays = (today: string, n: number) => day(new Date(new Date(`${today}T00:00:00Z`).getTime() + n * 86_400_000));

/**
 * Prisma reads a contract's deal and unit in a second query: a deal deleted in between (only test clean-ups delete
 * deals) comes back null although the relation is required, and `c.deal.id` took the whole dashboard down with a 500.
 */
const hasDeal = (c: ContractRecord): boolean => (c.deal as ContractRecord["deal"] | null)?.unit != null;

function toRow(c: ContractRecord, today: string): ContractRow {
  const status = label(c.status), endsOn = day(c.endsOn);
  // the deposit collected is held, not rent (client 29/11): «اتحصّل» is of the value
  const paid = c.installments.reduce((s, i) => s + (i.kind === "deposit" ? 0 : fromDecimal(i.paid.toFixed(2))), 0);
  const kind = c.kind as ContractKind;
  return {
    id: c.id, code: c.code, dealId: c.deal.id, dealCode: c.deal.code, client: c.deal.company, unitCode: c.deal.unit.code,
    startsOn: day(c.startsOn), endsOn, value: c.value.toFixed(2), escalation: Number(c.escalation), status,
    // a sale isn't renewed: never «قرّب يخلص» (client 29/11)
    endingSoon: kind === "rent" && endingSoon(status, endsOn, today), daysLeft: daysBetween(today, endsOn), paid: toDecimal(paid),
    kind, currency: c.currency as ContractCurrency,
  };
}
