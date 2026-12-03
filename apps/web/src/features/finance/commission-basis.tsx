"use client";
import { useTranslations } from "next-intl";
import type { CommissionStatement } from "@places/contracts";
import { Note, Table } from "@/components/ui";
import { money } from "./money";

type Deal = CommissionStatement["deals"][number];
export const rate = (d: Deal) => d.shares.map((s) => `${s.side === "seller" ? "Seller" : "Buyer"} · ${s.schemePercent}% × ${money(s.share)}`).join(" + ");

/**
 * Client 2/12 (Ahmed Ashraf) «جاية منين»: the deals behind a commission — each with its collections, his share, what's
 * owed, paid and left — or, for a Team Leader, the team's months it was posted on (target vs achieved, tier, members).
 * Payouts are stored per deal (CommissionPayout.dealId), so «اتصرف» is per deal; a TL's payouts have no deal.
 */
export function CommissionBasis({ s, deals, tl }: { s: CommissionStatement; deals: Deal[]; tl: boolean }) {
  const t = useTranslations("finance");
  return (
    <div className="wide">
      <h4 className="mini-h">{t("commissions.basisTitle")}</h4>
      {deals.length > 0 && <>
        <Table head={[t("commissions.deal"), t("commissions.client"), t("commissions.unit"), t("commissions.collections"), t("commissions.share"), t("commissions.commission"), t("commissions.paid"), t("commissions.remaining")]}
          rows={deals.map((d) => [<span key="c" className="mono">{d.code}</span>, d.company, <span key="u" className="mono">{d.unitCode}</span>,
            <span key="col">{d.collections.map((c) => <div key={c.date + c.amount}>{c.date} · {money(c.amount)}</div>)}</span>,
            rate(d), money(d.commission), Number(d.paid) ? money(d.paid) : "—", <b key="r">{money(d.due)}</b>])} />
        <p className="hint">{t("commissions.paidNote")}</p>
      </>}
      {tl && s.tl && <>
        <h4 className="mini-h">{t("commissions.tlBasisTitle")}</h4>
        <Table head={[t("commissions.month"), t("commissions.teamGoal"), t("commissions.achieved"), t("commissions.achievedPct"), t("commissions.tier"), t("commissions.teamCollections"), t("commissions.commission")]}
          rows={s.tl.months.map((m) => [<span key="m" className="mono">{m.month}</span>, m.basis ? money(m.basis.goal) : "—", m.basis ? money(m.basis.achieved) : "—",
            m.basis ? `${m.basis.achievedPercent}%` : "—", m.basis ? `${m.basis.tierPercent}%` : "—", m.basis ? money(m.basis.base) : "—", <b key="p">{money(m.posted)}</b>])} />
        {s.tl.months.map((m) => m.basis && <p key={m.month} className="hint"><span className="mono">{m.month}</span> · {m.basis.members.map((x) => t("commissions.member", { name: x.name, achieved: money(x.achieved), goal: money(x.goal), share: money(x.share) })).join(" · ")}</p>)}
        <p className="hint">{t("commissions.tlTotals", { posted: money(s.tl.posted), paid: money(s.tl.paid), due: money(s.tl.due) })}</p>
      </>}
      <Note><b>{t("commissions.owedTotal", { amount: money(s.balance) })}</b></Note>
    </div>
  );
}
