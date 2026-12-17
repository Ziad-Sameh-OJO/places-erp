import { Inject, Injectable } from "@nestjs/common";
import type { Prisma, PrismaClient } from "@places/db";
import type { CostCenterFilters, DealFilters, Page, TcrFilters } from "@places/contracts";
import { dayStart } from "@places/domain";
import { PRISMA } from "../../core/database/database.module";

const PERSON = { select: { id: true, name: true } } as const;
export const DEAL_ROW = {
  id: true, code: true, company: true, location: true, space: true, type: true, status: true, commissionOwner: true, commissionClient: true,
  closedAt: true, offTarget: true, fromTakenBack: true, sellerSide: true, note: true, targetBase: true, execDueAt: true, executedAt: true, papersOk: true, papersNote: true,
  unit: { select: { id: true, code: true } },
  participants: { select: { side: true, approved: true, employee: PERSON }, orderBy: { employee: { name: "asc" } } },
  payments: { select: { receivedAt: true }, orderBy: { receivedAt: "asc" }, take: 1 }, // 3.2 «Date» = the first collection's month
  tcrs: { select: { code: true }, orderBy: { code: "asc" } },
} satisfies Prisma.DealSelect;
const TCR = {
  id: true, code: true, employeeId: true, share: true, pct: true, commission: true,
  payment: { select: { id: true, side: true, amount: true, net: true, receivedAt: true, moveId: true, editedFrom: true, editReason: true } },
  signatures: { select: { employeeId: true, signedAt: true } },
} satisfies Prisma.TcrSelect;
/** client 2/12: a collection with what was taken off it and Ahmed's answer to «فاضل فلوس من الصفقة؟». */
export const PAYMENT = {
  id: true, side: true, amount: true, receivedAt: true, accountId: true, moveId: true, revenueId: true, net: true, vat: true, incomeTax: true, invoicePurchase: true,
  externalCommission: true, opsCommission: true, officeManagerPct: true, officeManager: true, tlPct: true, tl: true, charityPct: true, charity: true,
  closes: true, rest: true, restDueOn: true, invoice: true,
} satisfies Prisma.PaymentSelect;
const ORDER = [{ receivedAt: "asc" }, { createdAt: "asc" }] satisfies Prisma.PaymentOrderByWithRelationInput[];
const DEAL_DETAIL = {
  ...DEAL_ROW, leadId: true, source: true, externalCommission: true, reviewNote: true, reviewedById: true, reviewedAt: true, createdAt: true, createdById: true,
  lead: { select: { code: true, name: true } },
  tcrs: { select: TCR, orderBy: { code: "asc" } },
  payments: { select: PAYMENT, orderBy: ORDER },
} satisfies Prisma.DealSelect;
export type DealRowRecord = Prisma.DealGetPayload<{ select: typeof DEAL_ROW }>;
export type DealRecord = Prisma.DealGetPayload<{ select: typeof DEAL_DETAIL }>;

const MARKETING_ROW = { id: true, code: true, company: true, type: true, space: true, location: true, lead: { select: { name: true } } } satisfies Prisma.DealSelect;

/** The roles that close deals and can stand on the Buyer side («حد معاك في الديل Buyer؟»). */
const DEAL_MAKERS = ["sales", "tl"] as const;

/** Prisma only (M-02). The data scope comes in as a `where` built by the service. */
@Injectable()
export class DealsRepository {
  constructor(@Inject(PRISMA) private readonly db: PrismaClient) {}

  list(scope: Prisma.DealWhereInput, f: DealFilters, status: string | undefined, byLocation = true, closed?: { from: Date; to: Date } | null) {
    const where: Prisma.DealWhereInput = { AND: [scope, status ? { status: status as never } : {}, search(f.q, byLocation), closed ? { closedAt: { gte: closed.from, lt: closed.to } } : {}] };
    return this.db.$transaction([
      this.db.deal.findMany({ where, select: DEAL_ROW, orderBy: [{ closedAt: "desc" }, { id: "desc" }], skip: (f.page - 1) * f.pageSize, take: f.pageSize }),
      this.db.deal.count({ where }),
    ]);
  }

  /** 0.18: the live deals with a Seller waiting for Manar's approval, and their first waiting Seller. */
  sellerWaiting(scope: Prisma.DealWhereInput) {
    const waiting = { side: "SELLER", approved: false } as const;
    return this.db.deal.findMany({
      where: { AND: [scope, { participants: { some: waiting } }, { status: { notIn: ["REJECTED", "CANCELLED"] } }] },
      select: { id: true, code: true, location: true, space: true, unit: { select: { code: true } }, participants: { where: waiting, select: { employee: PERSON }, take: 1 } }, orderBy: { closedAt: "asc" }, take: 100,
    });
  }

  /** 0.18: the TCRs a salesperson is on and hasn't signed yet. */
  unsignedTcrs(scope: Prisma.DealWhereInput, employeeId: string) {
    return this.db.tcr.findMany({
      where: { deal: { AND: [scope, { status: { not: "CANCELLED" } }] }, signatures: { some: { employeeId, signedAt: null } } }, // a cancelled deal's TCRs aren't signed
      select: { id: true, code: true, deal: { select: { id: true, code: true } }, payment: { select: { amount: true } } }, orderBy: { code: "asc" }, take: 100,
    });
  }

  detail(scope: Prisma.DealWhereInput, id: string, tx: Prisma.TransactionClient = this.db) {
    return tx.deal.findFirst({ where: { AND: [scope, { id }] }, select: DEAL_DETAIL });
  }

  nextCode(tx: Prisma.TransactionClient) {
    return tx.$queryRaw<Array<{ n: bigint }>>`SELECT nextval('sales.deal_code_seq') AS n`; // created by the 5.1 migration
  }

  create(tx: Prisma.TransactionClient, data: Prisma.DealUncheckedCreateInput) {
    return tx.deal.create({ data, select: { id: true } });
  }

  /**
   * The review's change, only while the deal still waits for it: a second press (or a second tab) that read it before the
   * first one committed finds no row to change (Postgres re-checks the condition after the first one's lock).
   */
  async review(tx: Prisma.TransactionClient, id: string, data: Prisma.DealUncheckedUpdateManyInput): Promise<boolean> {
    return (await tx.deal.updateMany({ where: { id, status: "PENDING_REVIEW" }, data })).count === 1;
  }

  update(tx: Prisma.TransactionClient, id: string, data: Prisma.DealUncheckedUpdateInput) {
    return tx.deal.update({ where: { id }, data, select: { id: true } });
  }

  /** The Office Manager corrected the Buyer side: the new list replaces the old one. */
  async setBuyers(tx: Prisma.TransactionClient, dealId: string, buyers: string[]) {
    await tx.dealParticipant.deleteMany({ where: { dealId, OR: [{ side: "BUYER" }, { employeeId: { in: buyers } }] } });
    await tx.dealParticipant.createMany({ data: buyers.map((employeeId) => ({ dealId, employeeId, side: "BUYER" as const })) });
  }

  /** Active salespeople (and TLs); only these ids when given. */
  salespeople(ids?: string[]) {
    return this.db.employee.findMany({
      where: { ...(ids ? { id: { in: ids } } : {}), user: { status: { not: "DISABLED" }, roles: { some: { role: { key: { in: [...DEAL_MAKERS] } } } } } },
      select: { id: true, name: true }, orderBy: { name: "asc" },
    });
  }

  /** Q26 (4.9): the deals on the sheet with only what marketing may see. */
  forMarketing(f: Page, onSheet: string[]) {
    const where: Prisma.DealWhereInput = { status: { in: onSheet as never } };
    return this.db.$transaction([
      this.db.deal.findMany({ where, select: MARKETING_ROW, orderBy: [{ reviewedAt: "desc" }, { id: "desc" }], skip: (f.page - 1) * f.pageSize, take: f.pageSize }),
      this.db.deal.count({ where }),
    ]);
  }

  marketingNames(ids: string[], onSheet: string[]) {
    return ids.length ? this.db.deal.findMany({ where: { id: { in: ids }, status: { in: onSheet as never } }, select: { id: true, company: true, lead: { select: { name: true } } } }) : Promise.resolve([]);
  }

  onSheet(id: string, onSheet: string[], tx: Prisma.TransactionClient = this.db) {
    return tx.deal.findFirst({ where: { id, status: { in: onSheet as never } }, select: { id: true, code: true } });
  }

  /** M-11: on-sheet deals in scope with no contract yet. */
  contractable(scope: Prisma.DealWhereInput, onSheet: string[]) {
    return this.db.deal.findMany({
      where: { AND: [scope, { status: { in: onSheet as never }, contract: null }] },
      select: { id: true, code: true, company: true, type: true, space: true, location: true, unit: { select: { code: true } } }, orderBy: { closedAt: "desc" }, take: 200,
    });
  }

  /** A salesperson's account and their TL's (who the lead rules' «owner» / «ownerTl» are). */
  account(employeeId: string) {
    return this.db.employee.findUnique({ where: { id: employeeId }, select: { userId: true, teamLeader: { select: { userId: true } } } });
  }

  async userName(userId: string) {
    return (await this.db.employee.findUnique({ where: { userId }, select: { name: true } }))?.name ?? null;
  }

  /** 5.3: one collection at a time per deal, so two at once can't both pass «not above what's left». */
  lock(tx: Prisma.TransactionClient, id: string) {
    return tx.$executeRaw`SELECT 1 FROM sales."Deal" WHERE id = ${id} FOR UPDATE`;
  }

  /** 9.12: the client file the deal's lead joined at Done Deal (M-10 2.1). */
  async clientOf(tx: Prisma.TransactionClient, id: string) {
    return (await tx.deal.findUnique({ where: { id }, select: { lead: { select: { clientId: true } } } }))?.lead?.clientId ?? null;
  }

  /** In the order they came in: the last one carries Ahmed's latest answer (client 2/12 «فاضل فلوس من الصفقة؟»). */
  payments(tx: Prisma.TransactionClient, dealId: string) {
    return tx.payment.findMany({ where: { dealId }, select: { side: true, amount: true, receivedAt: true, net: true, closes: true, rest: true }, orderBy: ORDER });
  }

  /** client 2/12: «نسبة نانسي» goes to the Office Manager — the active one (the first by name if ever more than one). */
  officeManager(tx: Prisma.TransactionClient) {
    return tx.employee.findFirst({ where: { user: { status: "ACTIVE", roles: { some: { role: { key: "officemgr" } } } } }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  }

  /** client 2/12: each salesperson's Team Leader (the TL's % of the NET is his). */
  async teamLeadersOf(ids: string[], tx: Prisma.TransactionClient) {
    const rows = await tx.employee.findMany({ where: { id: { in: ids } }, select: { id: true, teamLeader: { select: { id: true, name: true } } } });
    return new Map(rows.map((r) => [r.id, r.teamLeader]));
  }

  /** client 2/12: what a corrected collection is worked out again from. */
  payment(tx: Prisma.TransactionClient, id: string) {
    return tx.payment.findUniqueOrThrow({ where: { id }, select: PAYMENT });
  }

  updatePayment(tx: Prisma.TransactionClient, id: string, data: Prisma.PaymentUncheckedUpdateInput) {
    return tx.payment.update({ where: { id }, data, select: { id: true } });
  }

  /** client 2/12 «تاريخ تحصيل الباقي»: the deals in scope still being collected, with their last collection's remainder. */
  openRests(scope: Prisma.DealWhereInput) {
    return this.db.deal.findMany({
      where: { AND: [scope, { status: { in: ["APPROVED", "PARTIALLY_COLLECTED"] } }] },
      select: { id: true, code: true, company: true, payments: { select: { rest: true, restDueOn: true }, orderBy: ORDER } },
    });
  }

  /** Q1 (review): the scheme % his posted commission used, kept on the deal so a later change of his % doesn't move his due. */
  freezePct(tx: Prisma.TransactionClient, dealId: string, employeeId: string, pct: number) {
    return tx.dealParticipant.updateMany({ where: { dealId, employeeId }, data: { commissionPct: pct } });
  }

  /** Q1 (review): the % each salesperson's posted commission on the deal used (only those already posted). */
  frozenPcts(tx: Prisma.TransactionClient, dealId: string) {
    return tx.dealParticipant.findMany({ where: { dealId, commissionPct: { not: null } }, select: { employeeId: true, commissionPct: true } });
  }

  /** 5.4: Manar's approval puts the waiting Seller on the deal. */
  approveSellers(tx: Prisma.TransactionClient, dealId: string) {
    return tx.dealParticipant.updateMany({ where: { dealId, side: "SELLER", approved: false }, data: { approved: true } });
  }

  /** 9.10: the collected deals (revenue booked, not cancelled) with their lead's area and campaign, by the report's filters. */
  costCenter(f: CostCenterFilters) {
    // the report's days are Cairo days (a deal closed at 1 a.m. belongs to that day, not the UTC one before)
    const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    return this.db.deal.findMany({
      where: {
        status: { in: ["PARTIALLY_COLLECTED", "FULLY_COLLECTED"] },
        ...(f.channel ? { source: f.channel } : {}),
        ...(f.salesId ? { participants: { some: { employeeId: f.salesId } } } : {}),
        ...(f.from || f.to ? { closedAt: { ...(f.from ? { gte: dayStart(f.from) } : {}), ...(f.to ? { lt: dayStart(nextDay(f.to)) } : {}) } } : {}),
        ...(f.area || f.campaignId ? { lead: { ...(f.area ? { area: f.area } : {}), ...(f.campaignId ? { campaignId: f.campaignId } : {}) } } : {}),
      },
      select: {
        ...DEAL_ROW, source: true, externalCommission: true,
        payments: { select: { side: true, amount: true, net: true, closes: true, rest: true, vat: true, incomeTax: true, opsCommission: true, externalCommission: true, invoicePurchase: true, officeManager: true, tl: true }, orderBy: ORDER },
        lead: { select: { area: true, campaign: { select: { id: true, name: true, spent: true } } } },
      },
      orderBy: { closedAt: "desc" },
    });
  }

  /**
   * client 2/12 «الـ TCRs»: the TCRs made in the period (Cairo days), of a salesperson (his own, or an old one he's on),
   * on deals matching the search, by signature state; newest first. Commission state is worked out by the service.
   */
  tcrReport(f: Omit<TcrFilters, "page" | "paid">, take: number) {
    const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    return this.db.tcr.findMany({
      where: {
        AND: [
          f.from || f.to ? { createdAt: { ...(f.from ? { gte: dayStart(f.from) } : {}), ...(f.to ? { lt: dayStart(nextDay(f.to)) } : {}) } } : {},
          f.salesId ? { OR: [{ employeeId: f.salesId }, { employeeId: null, signatures: { some: { employeeId: f.salesId } } }] } : {},
          f.q ? { deal: search(f.q, false) } : {},
          f.signed === "all" ? { signatures: { none: { signedAt: null } } } : f.signed === "waiting" ? { signatures: { some: { signedAt: null } } } : {},
        ],
      },
      select: {
        ...TCR, createdAt: true, paymentId: true,
        deal: { select: { ...DEAL_ROW, participants: { select: { side: true, approved: true, employee: PERSON }, orderBy: { employee: { name: "asc" } } } } },
        payouts: { select: { employeeId: true, amount: true } },
      },
      orderBy: { code: "desc" },
      take,
    });
  }

  /** Q40: each campaign's Qualified leads. */
  async qualifiedLeads(campaignIds: string[]) {
    const rows = await this.db.lead.groupBy({ by: ["campaignId"], where: { qualified: true, campaignId: { in: campaignIds } }, _count: { _all: true } });
    return new Map(rows.map((r) => [r.campaignId!, r._count._all]));
  }

  campaigns() {
    return this.db.campaign.findMany({ select: { id: true, name: true }, orderBy: { startsOn: "desc" } });
  }

  /** 5.8: the TLs of these salespeople. */
  async teamLeaders(ids: string[], tx: Prisma.TransactionClient) {
    const rows = await tx.employee.findMany({ where: { id: { in: ids }, teamLeaderId: { not: null } }, select: { teamLeaderId: true } });
    return [...new Set(rows.map((r) => r.teamLeaderId!))];
  }

  /** 5.8: one TL month worked out at a time, so two collections at once can't both book the same difference. */
  lockKey(tx: Prisma.TransactionClient, key: string) {
    return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
  }

  addPayment(tx: Prisma.TransactionClient, data: Prisma.PaymentUncheckedCreateInput) {
    return tx.payment.create({ data, select: { id: true } });
  }

  /** 5.15: the corrected amount, and the one it replaced with the reason («اتعدّل يدوي»). */
  correctPayment(tx: Prisma.TransactionClient, id: string, data: { amount: string; editedFrom: string; editReason: string }) {
    return tx.payment.update({ where: { id }, data, select: { id: true } });
  }

  /** 5.15 · 5.12: a corrected collection's TCRs are signed again by everyone who had signed them. */
  resetSignatures(tx: Prisma.TransactionClient, paymentId: string) {
    return tx.tcrSignature.updateMany({ where: { tcr: { paymentId }, signedAt: { not: null } }, data: { signedAt: null } });
  }

  /** client 2/12: a corrected collection's TCR takes the salesperson's new share and commission. */
  setTcrMoney(tx: Prisma.TransactionClient, id: string, data: { share: string; pct: number; commission: string }) {
    return tx.tcr.update({ where: { id }, data, select: { id: true } });
  }

  nextTcr(tx: Prisma.TransactionClient) {
    return tx.$queryRaw<Array<{ n: bigint }>>`SELECT nextval('sales.tcr_code_seq') AS n`; // created by the 5.12 migration
  }

  /** 5.12 · client 2/12: one salesperson's TCR on a collection — his share of the NET, % and commission — for him to sign. */
  addTcr(tx: Prisma.TransactionClient, data: { code: number; dealId: string; paymentId: string; employeeId: string; share: string; pct: number; commission: string }) {
    return tx.tcr.create({ data: { ...data, signatures: { create: [{ employeeId: data.employeeId }] } }, select: { id: true } });
  }

  /** A TCR of a deal in the caller's scope. */
  tcr(scope: Prisma.DealWhereInput, dealId: string, id: string, tx: Prisma.TransactionClient = this.db) {
    return tx.tcr.findFirst({ where: { id, deal: { AND: [scope, { id: dealId }] } }, select: { ...TCR, deal: { select: { status: true } } } });
  }

  /** Only an unsigned line: two clicks at once sign once. */
  sign(tx: Prisma.TransactionClient, tcrId: string, employeeId: string, signedAt: Date) {
    return tx.tcrSignature.updateMany({ where: { tcrId, employeeId, signedAt: null }, data: { signedAt } });
  }

  /** Each salesperson's scheme % (M-02: their commission is that % of their share). */
  schemes(ids: string[], tx: Prisma.TransactionClient = this.db) {
    return tx.employee.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, commissionPct: true } });
  }

  /** 9.15: the approved deals a salesperson is on, with every collection (his «كشف عمولة»). */
  commissionDeals(employeeId: string, tx: Prisma.TransactionClient = this.db) {
    return tx.deal.findMany({
      where: { participants: { some: { employeeId } }, status: { in: ["APPROVED", "PARTIALLY_COLLECTED", "FULLY_COLLECTED"] } },
      select: { ...DEAL_DETAIL, payments: { select: { side: true, amount: true, receivedAt: true, net: true, closes: true, rest: true }, orderBy: ORDER },
        participants: { select: { side: true, approved: true, commissionPct: true, employee: PERSON }, orderBy: { employee: { name: "asc" } } } }, orderBy: { closedAt: "desc" },
    });
  }

  payouts(employeeId: string, tx: Prisma.TransactionClient = this.db) {
    return tx.commissionPayout.findMany({ where: { employeeId }, select: { id: true, dealId: true, amount: true, moveId: true, deal: { select: { code: true } }, tcr: { select: { code: true } } }, orderBy: { createdAt: "asc" } });
  }

  payoutByMove(moveId: string) {
    return this.db.commissionPayout.findFirst({ where: { moveId }, select: { employeeId: true, dealId: true, amount: true } });
  }

  addPayout(tx: Prisma.TransactionClient, data: Prisma.CommissionPayoutUncheckedCreateInput) {
    return tx.commissionPayout.create({ data, select: { id: true } });
  }

  /** 9.15: every salesperson / TL with their own 21103 account (opened the first time commission was due). */
  commissionAccounts() {
    return this.db.account.findMany({ where: { partyType: "sales" }, select: { id: true, code: true, name: true, partyId: true }, orderBy: { code: "asc" } });
  }

  employeeNames(ids: string[]) {
    return this.db.employee.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, userId: true } });
  }
}

/**
 * Search the sheet by company, deal code, unit code or a salesperson's name (M-02 5.2). `byLocation` false: the
 * location is hidden from the caller (M-09), so it isn't searched (a match would tell it).
 */
export function search(q: string | undefined, byLocation = true): Prisma.DealWhereInput {
  if (!q) return {};
  const has = { contains: q, mode: "insensitive" } as const;
  return { OR: [{ company: has }, { code: has }, ...(byLocation ? [{ location: has }] : []), { unit: { code: has } }, { participants: { some: { employee: { name: has } } } }] };
}
