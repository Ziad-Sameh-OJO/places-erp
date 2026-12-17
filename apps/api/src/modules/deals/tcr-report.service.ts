import { Injectable } from "@nestjs/common";
import type { TcrFilters, TcrReport, TcrReportRow } from "@places/contracts";
import { fromDecimal, localDate, splitDeal, tcrCode, tcrPaid, toDecimal, type Piasters } from "@places/domain";
import { EXPORT_LIMIT } from "../../core/http/excel";
import { DealsRepository } from "./deals.repository";
import { toMoney } from "./deals.service";

const dec = (v: { toFixed(n: number): string }): Piasters => fromDecimal(v.toFixed(2));
const PAGE = 50;

/**
 * client 2/12 «عايزين مكان ريبورتات للـ TCRs اللي طلعت» (finance ← «الـ TCRs»): each TCR with its collection, the
 * salesperson's share of the NET, %, commission, who signed, and what was paid against it. A TCR made before 2/12 (one
 * for everyone on the collection) has no stored split: it's worked out on that collection as its PDF prints it.
 */
@Injectable()
export class TcrReportService {
  constructor(private readonly repo: DealsRepository) {}

  async report(f: TcrFilters): Promise<TcrReport> {
    const [tagged, sales] = await Promise.all([this.rows(f), this.repo.salespeople()]);
    const all = tagged.map((x) => x.row);
    const sum = (k: "commission" | "paid" | "remaining", rows = all) => toDecimal(rows.reduce((t, r) => t + fromDecimal(r[k]), 0));
    const collections = new Map(tagged.map((x) => [x.paymentId, fromDecimal(x.row.amount)])); // per-salesperson TCRs share one collection
    const by = new Map<string, { id: string; name: string; rows: typeof all }>();
    for (const r of all) for (const p of r.people) by.set(p.id, { id: p.id, name: p.name, rows: [...(by.get(p.id)?.rows ?? []), r] });
    const page = all.slice((f.page - 1) * PAGE, f.page * PAGE);
    return {
      items: page, total: all.length, page: f.page, pageSize: PAGE,
      totals: { count: all.length, amount: toDecimal([...collections.values()].reduce((t, x) => t + x, 0)), commission: sum("commission"), paid: sum("paid"), remaining: sum("remaining") },
      bySales: [...by.values()].sort((a, b) => a.name.localeCompare(b.name, "ar"))
        .map((s) => ({ id: s.id, name: s.name, count: s.rows.length, commission: sum("commission", s.rows), remaining: sum("remaining", s.rows) })),
      options: { sales },
    };
  }

  /** The export: every row of the filtered set (up to the export limit). */
  async exportRows(f: Omit<TcrFilters, "page">): Promise<TcrReportRow[]> {
    return (await this.rows({ ...f, page: 1 })).map((x) => x.row);
  }

  // shortcut: the commission state is computed here, so the filtered set is read whole (≤ EXPORT_LIMIT TCRs); move it to SQL if TCRs reach that many
  private async rows(f: TcrFilters): Promise<Array<{ row: TcrReportRow; paymentId: string }>> {
    const tcrs = await this.repo.tcrReport(f, EXPORT_LIMIT);
    const old = [...new Set(tcrs.filter((t) => !t.employeeId).flatMap((t) => t.signatures.map((s) => s.employeeId)))];
    const schemes = new Map((await this.repo.schemes(old)).map((e) => [e.id, Number(e.commissionPct ?? 0)]));
    const rows = tcrs.map((t) => {
      const d = t.deal, name = (id: string) => d.participants.find((p) => p.employee.id === id)?.employee.name ?? "";
      const side = (id: string) => d.participants.find((p) => p.employee.id === id)?.side;
      const ids = t.signatures.map((s) => s.employeeId);
      const split = t.employeeId
        ? [{ share: dec(t.share ?? 0), commission: dec(t.commission ?? 0) }]
        : splitDeal({ ...toMoney(d, [t.payment]), targetBase: null, buyers: ids.filter((x) => side(x) === "BUYER"), sellers: ids.filter((x) => side(x) === "SELLER") }, (id) => schemes.get(id) ?? 0);
      const commission = split.reduce((s, x) => s + x.commission, 0), paid = t.payouts.reduce((s, p) => s + dec(p.amount), 0);
      // 9.6: a cancelled deal's commission was reversed, so nothing on its TCRs is owed any more (the TCR and what was paid stay listed)
      const remaining = d.status === "CANCELLED" ? 0 : Math.max(0, commission - paid);
      const row: TcrReportRow = {
        id: t.id, code: tcrCode(t.code), date: localDate(t.createdAt), dealId: d.id, deal: d.code, company: d.company, unit: d.unit.code, side: t.payment.side as "owner" | "client",
        people: t.signatures.map((s) => ({ id: s.employeeId, name: name(s.employeeId), signedAt: s.signedAt?.toISOString() ?? null })),
        amount: t.payment.amount.toFixed(2), share: toDecimal(split.reduce((s, x) => s + x.share, 0)), pct: t.pct == null ? null : Number(t.pct),
        commission: toDecimal(commission), paid: toDecimal(paid), remaining: toDecimal(remaining), state: tcrPaid(commission, paid),
      };
      return { row, paymentId: t.paymentId };
    });
    return f.paid ? rows.filter((x) => x.row.state === f.paid) : rows;
  }
}
