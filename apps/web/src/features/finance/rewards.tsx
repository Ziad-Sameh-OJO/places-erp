"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import type { RewardKindKey, RewardsView } from "@places/contracts";
import { KpiTile } from "@/components/blocks";
import { Card, Empty, Icon, Table } from "@/components/ui";
import { api } from "@/lib/api";
import { useMe } from "@/lib/me";
import { money } from "./money";
import { useCash } from "./use-finance";
import { MoveForm } from "./move-form";
import { VoucherById } from "./voucher";

const KINDS: RewardKindKey[] = ["bonus", "target", "gift", "ideal", "ops", "other", "kpi"];

/**
 * Client 14/12 (Ahmed Ashraf): «المكافآت» — every reward of a year (a «صرف مكافأة» voucher, or a month's KPI reward
 * with the salary), filtered by employee and kind: what each one got, of which kind, and every amount.
 */
export function Rewards() {
  const t = useTranslations("finance.rewards");
  const tf = useTranslations("finance");
  const { can, part } = useMe();
  const now = Number(new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }).slice(0, 4));
  const [year, setYear] = useState(now);
  const [userId, setUserId] = useState("");
  const [kind, setKind] = useState("");
  const [paying, setPaying] = useState(false);
  const [voucher, setVoucher] = useState<string | null>(null);
  const cash = useCash().data;
  const qs = new URLSearchParams({ year: String(year), ...(userId ? { userId } : {}), ...(kind ? { kind } : {}) }).toString();
  const q = useQuery({ queryKey: ["finance", "rewards", qs], queryFn: () => api.get<RewardsView>(`/finance/rewards?${qs}`) });
  const v = q.data;
  const shownKinds = kind ? [kind as RewardKindKey] : KINDS.filter((k) => v?.people.some((p) => p.byKind[k]));
  return (
    <Card title={t("title")} icon="gift" sub={t("sub")}
      extra={can("finance", "create") && part("finance", "btnPayroll") && cash && <button className="btn" onClick={() => setPaying(true)}><Icon name="wallet" />{t("pay")}</button>}>
      <div className="toolbar">
        <select className="input" style={{ width: "auto" }} value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label={t("year")}>
          {[now, now - 1, now - 2].map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
        <select className="input" style={{ width: "auto" }} value={userId} onChange={(e) => setUserId(e.target.value)} aria-label={t("employee")}>
          <option value="">{t("allEmployees")}</option>
          {v?.employees.map((p) => <option key={p.userId} value={p.userId}>{p.name}</option>)}
        </select>
        <select className="input" style={{ width: "auto" }} value={kind} onChange={(e) => setKind(e.target.value)} aria-label={t("kind")}>
          <option value="">{t("allKinds")}</option>
          {KINDS.map((k) => <option key={k} value={k}>{t(`kinds.${k}`)}</option>)}
        </select>
      </div>
      {!v ? <Empty text={q.error ? q.error.message : tf("common.loading")} icon="clock" /> : (
        <>
          <div className="kpis sm">
            <KpiTile label={t("total")} value={money(v.total)} icon="wallet" tone="ok" />
            <KpiTile label={t("people")} value={String(v.people.length)} icon="users" />
            <KpiTile label={t("count")} value={String(v.items.length)} icon="list" />
          </div>
          {/* each employee: the year's total and each kind — a row filters the details to them */}
          <Table head={[t("name"), t("sum"), ...shownKinds.map((k) => t(`kinds.${k}`))]} empty={t("empty")} onRow={(i) => setUserId(v.people[i]!.userId)}
            rows={v.people.map((p) => [<b key="n">{p.name}</b>, <b key="s">{money(p.total)}</b>, ...shownKinds.map((k) => (p.byKind[k] ? money(p.byKind[k]!) : "—"))])} />
          <h4>{t("details")}</h4>
          <Table head={[t("date"), t("name"), t("kind"), t("amount"), t("memo"), t("no")]} empty={t("empty")}
            rows={v.items.map((x) => [x.date, x.name, t(`kinds.${x.kind}`), <b key="a">{money(x.amount)}</b>, <span key="m" className="wrap">{x.memo}</span>,
              x.no && !x.id.startsWith("kpi:") ? <a key="v" className="click mono" onClick={() => setVoucher(x.id)}>{x.no}</a> : "—"])} />
        </>
      )}
      {paying && cash && <MoveForm kind="reward" cash={cash} onClose={() => setPaying(false)} onSaved={(r) => { setPaying(false); setVoucher(r.move.id); void q.refetch(); }} />}
      {voucher && <VoucherById id={voucher} onClose={() => setVoucher(null)} />}
    </Card>
  );
}
