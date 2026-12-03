import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Prisma, PrismaClient } from "@places/db";
import type { CommissionPaid, CommissionPerson, CommissionStatement, CommissionVoucher, PayCommission } from "@places/contracts";
import { formatEGP, fromDecimal, localDate, payoutDue, payoutProblem, payoutState, splitDeal, tcrCode, toDecimal, type Piasters } from "@places/domain";
import { PRISMA } from "../../core/database/database.module";
import { esc } from "../../core/documents/documents.service";
import { TargetsService } from "../kpis/targets.service";
import { AuditService } from "../../core/audit/audit.service";
import { NotificationsService } from "../../core/notifications/notifications.service";
import type { CurrentUser } from "../../core/auth/current-user.decorator";
import { LedgerService } from "../finance/ledger.service";
import { VouchersService } from "../finance/vouchers.service";
import { DealsRepository } from "./deals.repository";
import { toMoney } from "./deals.service";

const dec = (v: { toFixed(n: number): string }): Piasters => fromDecimal(v.toFixed(2));

/**
 * M-07 9.15 (the accountant's meeting, 4 Nov): «كشف عمولة» per salesperson and «صرف عمولة سيلز» — on one fully collected
 * deal against the TCR they sign, or a Team Leader's commission without a deal (5.8) — Dr their 21103 account / Cr the safe.
 */
@Injectable()
export class CommissionsService {
  constructor(
    @Inject(PRISMA) private readonly db: PrismaClient,
    private readonly repo: DealsRepository,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly ledger: LedgerService,
    private readonly vouchers: VouchersService,
    private readonly targets: TargetsService,
  ) {}

  /** «صرف عمولة سيلز»'s picker: everyone with a 21103 account and what's owed to them. */
  async people(): Promise<CommissionPerson[]> {
    const [accounts, { balance }] = await Promise.all([this.repo.commissionAccounts(), this.ledger.balances()]);
    return accounts.map((a) => ({ employeeId: a.partyId!, name: a.name, code: a.code, balance: toDecimal(balance.get(a.id) ?? 0) }));
  }

  async statement(employeeId: string): Promise<CommissionStatement> {
    const [emp] = await this.repo.employeeNames([employeeId]);
    if (!emp) throw new NotFoundException("الموظف مش موجود");
    const [{ rows, balance, tlDue, account }, payouts] = await Promise.all([this.dues(employeeId, this.db), this.repo.payouts(employeeId)]);
    const [moves, tl] = await Promise.all([Promise.all(payouts.map((p) => this.vouchers.get(p.moveId))), this.tlBasis(employeeId, account?.id ?? null, payouts, tlDue)]);
    return {
      employee: { id: emp.id, name: emp.name }, balance: toDecimal(balance), tlDue: toDecimal(Math.max(0, tlDue)), tl,
      deals: rows.map(({ due, ...r }) => ({ ...r, due: toDecimal(due) })),
      payouts: payouts.map((p, i) => ({ id: p.id, moveId: p.moveId, move: moves[i]!.no, date: moves[i]!.date, deal: p.deal?.code ?? null, tcr: p.tcr ? tcrCode(p.tcr.code) : null, amount: p.amount.toFixed(2) })),
    };
  }

  /** A «صرف عمولة» voucher with what it was paid on (client 2/12): the deal or the TL's months, from his statement. */
  async voucher(moveId: string): Promise<CommissionVoucher> {
    const p = await this.repo.payoutByMove(moveId);
    if (!p) throw new NotFoundException("السند ده مش صرف عمولة");
    return { moveId, dealId: p.dealId, amount: p.amount.toFixed(2), statement: await this.statement(p.employeeId) };
  }

  /** The voucher's PDF (12.12) with «جاية منين» under its entry; left out when the amounts are hidden (M-09). */
  async voucherPdf(moveId: string, hidden: ReadonlySet<string>) {
    const v = await this.voucher(moveId);
    return this.vouchers.pdf(moveId, hidden, hidden.has("amount") ? "" : basisHtml(v));
  }

  async pay(me: CurrentUser, input: PayCommission): Promise<CommissionPaid> {
    const amount = fromDecimal(input.amount);
    const out = await this.db.$transaction(async (tx) => {
      // one payout per person at a time, and none while the deal is being cancelled or collected
      await this.repo.lockKey(tx, `commission-payout:${input.employeeId}`);
      if (input.dealId) await this.repo.lock(tx, input.dealId);
      const [emp] = await this.repo.employeeNames([input.employeeId]);
      if (!emp) throw new BadRequestException("اختار السيلز");
      const { rows, balance, tlDue, account } = await this.dues(input.employeeId, tx);
      const row = input.dealId ? rows.find((r) => r.dealId === input.dealId) : undefined;
      if (input.dealId && !row) throw new BadRequestException("الصفقة دي مش من صفقاته");
      const tcr = input.tcrId ? row?.tcrs.find((t) => t.id === input.tcrId) : undefined;
      if (input.tcrId && !tcr) throw new BadRequestException("الـ TCR دي مش عليه في الصفقة دي");
      const due = row ? row.due : tlDue;
      const problem = payoutProblem(due, balance, amount);
      if (problem) throw new BadRequestException(problem);
      const what = row ? `على ${row.code}` : "(Team Leader)"; // i18n-part: «عمولة / صرف عمولة … على …»
      const move = await this.vouchers.recordCommissionPayout(me, {
        fromId: input.fromId, accountId: account!.id, amount, party: emp.name, partyId: emp.userId, ...(row ? { ref: tcr ? `${row.code} · ${tcr.code}` : row.code } : {}),
        memo: input.memo || `عمولة ${emp.name} ${what}`, date: input.date, // i18n-part: «عمولة {name} على {code}»
      }, tx);
      const payout = await this.repo.addPayout(tx, { employeeId: emp.id, dealId: row?.dealId ?? null, tcrId: tcr?.id ?? null, amount: toDecimal(amount), moveId: move.id, createdById: me.id });
      await this.audit.record({ module: "deals", entity: "CommissionPayout", entityId: payout.id, action: "create", userId: me.id,
        after: { employeeId: emp.id, deal: row?.code ?? null, tcr: tcr?.code ?? null, amount: toDecimal(amount), move: move.no, entry: move.entry, summary: `صرف عمولة ${emp.name} ${what}` } }, tx); // i18n-part: «صرف عمولة {name} على {code}»
      return { userId: emp.userId, what, tcr, result: { moveId: move.id, move: move.no, entry: move.entry, due: toDecimal(due - amount), signed: tcr ? tcr.signed : null } };
    });
    const sign = out.tcr && !out.tcr.signed ? ` · امضي على ${out.tcr.code}` : ""; // i18n-part: «اتصرفتلك عمولة … · امضي على …»
    await this.notifications.notify({ event: "finance.commission_paid", userIds: [out.userId], link: "/deals", text: `اتصرفتلك عمولة ${formatEGP(amount)} ${out.what} · ${out.result.move}${sign}` });
    return out.result;
  }

  /** Each deal's due (commission once fully collected − paid on it), his 21103 balance, and what's left of it outside the deals: the TL's part. */
  private async dues(employeeId: string, tx: Prisma.TransactionClient) {
    const [deals, payouts, { account, balance }] = await Promise.all([
      this.repo.commissionDeals(employeeId, tx), this.repo.payouts(employeeId, tx), this.ledger.partyBalance("sales", employeeId, tx),
    ]);
    const ids = [...new Set(deals.flatMap((d) => d.participants.map((p) => p.employee.id)))];
    const schemes = new Map((await this.repo.schemes(ids, tx)).map((e) => [e.id, Number(e.commissionPct ?? 0)]));
    const rows = deals.flatMap((d) => {
      // Q1 (review): the % frozen when his commission was posted, like the entry; today's scheme only before that
      const frozen = new Map(d.participants.filter((p) => p.commissionPct !== null).map((p) => [p.employee.id, Number(p.commissionPct)]));
      const schemeOf = (id: string) => frozen.get(id) ?? schemes.get(id) ?? 0;
      const money = toMoney(d, d.payments);
      const shares = splitDeal(money, schemeOf).filter((s) => s.salesId === employeeId);
      if (!shares.length) return []; // a Seller still waiting for Manar (5.4)
      const paid = payouts.filter((p) => p.dealId === d.id).reduce((s, p) => s + dec(p.amount), 0);
      const due = payoutDue(money, employeeId, schemeOf, paid);
      return [{
        dealId: d.id, code: d.code, company: d.company, unitCode: d.unit.code, placesCommission: toDecimal(money.commissionOwner + money.commissionClient), status: money.status,
        state: payoutState(money, due), shares: shares.map((s) => ({ side: s.side, schemePercent: s.schemePercent, share: toDecimal(s.share) })),
        commission: toDecimal(shares.reduce((a, s) => a + s.commission, 0)), paid: toDecimal(paid), due,
        tcrs: d.tcrs.flatMap((t) => {
          const mine = t.signatures.find((s) => s.employeeId === employeeId);
          return mine ? [{ id: t.id, code: tcrCode(t.code), amount: t.payment.amount.toFixed(2), side: t.payment.side as "owner" | "client", signed: !!mine.signedAt }] : [];
        }),
        collections: d.payments.map((p) => ({ date: localDate(p.receivedAt), amount: p.amount.toFixed(2) })).sort((a, b) => a.date.localeCompare(b.date)),
      }];
    });
    return { rows, balance, account, tlDue: balance - rows.reduce((s, r) => s + r.due, 0) };
  }

  /** 5.8 · client 2/12: each month's TL commission posted to his account, with the team figures it came from (TargetsService). */
  private async tlBasis(employeeId: string, accountId: string | null, payouts: Array<{ dealId: string | null; amount: { toFixed(n: number): string } }>, tlDue: Piasters): Promise<CommissionStatement["tl"]> {
    if (!accountId) return null;
    // #671: the TL's % is booked on each collection («deal-collection»); the monthly tiers («tl-commission») only correct it
    const byMonth = new Map<string, Piasters>();
    for (const [k, v] of await this.ledger.creditedBySource(accountId, "tl-commission")) if (k.startsWith(`${employeeId}:`)) byMonth.set(k.slice(employeeId.length + 1), (byMonth.get(k.slice(employeeId.length + 1)) ?? 0) + v);
    for (const [m, v] of await this.ledger.creditedByMonth(accountId, "deal-collection")) byMonth.set(m, (byMonth.get(m) ?? 0) + v);
    const posted = [...byMonth].filter(([, v]) => v !== 0).sort(([a], [b]) => b.localeCompare(a));
    if (!posted.length) return null;
    const months = await Promise.all(posted.map(async ([month, v]) => {
      const b = (await this.targets.tlCommissions([employeeId], month, this.db))[0]?.basis;
      return { month, posted: toDecimal(v), basis: b ? {
        goal: toDecimal(b.goal), achieved: toDecimal(b.achieved), achievedPercent: Math.round(b.achievedPercent * 10) / 10, tierPercent: b.tier.percent,
        base: toDecimal(b.members.reduce((s, m) => s + m.shareOfCollections, 0)), commission: toDecimal(b.commission),
        members: b.members.map((m) => ({ name: m.name, goal: toDecimal(m.goal), achieved: toDecimal(m.achieved), share: toDecimal(m.shareOfCollections) })),
      } : null };
    }));
    return {
      posted: toDecimal(posted.reduce((s, [, v]) => s + v, 0)), due: toDecimal(Math.max(0, tlDue)),
      paid: toDecimal(payouts.filter((p) => !p.dealId).reduce((s, p) => s + dec(p.amount), 0)), months,
    };
  }
}

/** «جاية منين» on the printed voucher (client 2/12): the deal it paid, or the TL's months and their basis. */
function basisHtml(v: CommissionVoucher): string {
  const s = v.statement, amt = (x: string) => esc(formatEGP(fromDecimal(x)));
  const table = (head: string[], rows: string[][]) => `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  const deal = s.deals.find((d) => d.dealId === v.dealId);
  const body = deal
    ? table(["الصفقة", "العميل", "الوحدة", "التحصيلات", "نصيبه", "عمولته", "اتصرف منها", "الباقي"], [[ // ar-only: the printed voucher is Arabic
      esc(deal.code), esc(deal.company), esc(deal.unitCode), deal.collections.map((c) => `${esc(c.date)} · ${amt(c.amount)}`).join("<br>"),
      deal.shares.map((x) => `${x.side === "seller" ? "Seller" : "Buyer"} ${x.schemePercent}% × ${amt(x.share)}`).join("<br>"), amt(deal.commission), amt(deal.paid), amt(deal.due)]])
    : s.tl ? table(["الشهر", "تارجت الفريق", "المحقق", "نسبة التحقيق", "الشريحة", "تحصيلات الفريق", "العمولة"], s.tl.months.map((m) => [ // ar-only: the printed voucher is Arabic
      esc(m.month), m.basis ? amt(m.basis.goal) : "—", m.basis ? amt(m.basis.achieved) : "—", m.basis ? `${m.basis.achievedPercent}%` : "—",
      m.basis ? `${m.basis.tierPercent}%` : "—", m.basis ? amt(m.basis.base) : "—", amt(m.posted)]))
      + `<p>عمولة الـ Team Leader المترحّلة ${amt(s.tl.posted)} · اتصرف ${amt(s.tl.paid)} · الباقي ${amt(s.tl.due)}</p>` // ar-only: the printed voucher is Arabic
    : "";
  return `<h2>جاية منين · ${esc(s.employee.name)}</h2>${body}<p>كل المستحق له النهاردة ${amt(s.balance)}</p>`; // ar-only: the printed voucher is Arabic
}
