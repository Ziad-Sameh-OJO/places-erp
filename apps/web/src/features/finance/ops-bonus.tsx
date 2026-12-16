"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import type { OpsBonusView } from "@places/contracts";
import { KpiTile } from "@/components/blocks";
import { Card, Chip, Empty, Table } from "@/components/ui";
import { api } from "@/lib/api";
import { useMe } from "@/lib/me";
import { serverText } from "@/lib/server-text";
import { money } from "./money";
import { useCash } from "./use-finance";
import { MoveForm, type MovePrefill } from "./move-form";
import { VoucherById } from "./voucher";

/**
 * Client 14/12: the operations get no % of a deal; each has a fixed bonus on their file, due every quarter. The quarter's
 * due, what was paid against it, what's left; «اصرف» opens a «صرف مكافأة» voucher for that person and that quarter.
 */
export function OpsBonus() {
  const t = useTranslations("finance.opsBonus");
  const tf = useTranslations("finance");
  const { can, part } = useMe();
  const [period, setPeriod] = useState("");
  const [pay, setPay] = useState<MovePrefill | null>(null);
  const [voucher, setVoucher] = useState<string | null>(null);
  const cash = useCash().data;
  const q = useQuery({ queryKey: ["finance", "ops-bonus", period], queryFn: () => api.get<OpsBonusView>(`/finance/ops-bonus${period ? `?period=${period}` : ""}`) });
  const v = q.data;
  const payable = can("finance", "create") && part("finance", "btnPayroll") && !!cash; // client 16/12 (Nancy): a part of its own
  return (
    <Card title={t("title")} icon="users" sub={t("sub")}
      extra={v && <select className="input" style={{ width: "auto" }} value={v.period} onChange={(e) => setPeriod(e.target.value)} aria-label={t("quarter")}>
        {v.periods.map((p) => <option key={p.id} value={p.id}>{serverText(p.label)}</option>)}
      </select>}>
      {!v ? <Empty text={q.error ? q.error.message : tf("common.loading")} icon="clock" /> : (
        <>
          <div className="kpis sm">
            <KpiTile label={t("total")} value={money(v.total)} icon="wallet" />
            <KpiTile label={t("paidTotal")} value={money(v.paid)} icon="check" tone="ok" />
            <KpiTile label={t("leftTotal")} value={money(v.left)} icon="clock" tone={Number(v.left) ? "warn" : "ok"} />
          </div>
          <Table head={[t("name"), t("department"), t("amount"), t("paid"), t("left"), ""]} empty={t("empty")}
            rows={v.people.map((p) => [<b key="n">{p.name}</b>, serverText(p.department), money(p.amount), money(p.paid), <b key="l">{money(p.left)}</b>,
              Number(p.left) > 0 ? (payable ? <button key="b" className="btn sm" onClick={() => setPay({ partyId: p.userId, rewardKind: "ops", rewardPeriod: v.period, amount: p.left, memo: t("memo", { period: v.period }) })}>{t("pay")}</button> : "—")
                : <Chip key="d" tone="ok">{t("done")}</Chip>])} />
        </>
      )}
      {pay && cash && <MoveForm kind="reward" cash={cash} prefill={pay} onClose={() => setPay(null)} onSaved={(r) => { setPay(null); setVoucher(r.move.id); void q.refetch(); }} />}
      {voucher && <VoucherById id={voucher} onClose={() => setVoucher(null)} />}
    </Card>
  );
}
