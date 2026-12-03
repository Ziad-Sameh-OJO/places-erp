"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { SeatProfitView } from "@places/contracts";
import { localDate, quarterOfDay } from "@places/domain";
import { Card, Chip, Table } from "@/components/ui";
import { KpiTile } from "@/components/blocks";
import { PeriodPicker } from "@/components/period-picker";
import { api } from "@/lib/api";
import { money } from "@/lib/format";
import { serverText } from "@/lib/server-text";

type Kind = "month" | "quarter" | "year";

/**
 * finance, client 2/12 «الربحية»: each building's gross (client rent − landlord rent) and net profit (minus the month's
 * share of the fit-out and other expenses), all from the sheet's own cells; this month / quarter / year on top, then
 * any month, quarter or year picked. A row missing an input says what's missing instead of a number.
 */
export function ProfitCard() {
  const t = useTranslations("sheets.profit");
  const today = localDate(new Date());
  const [kind, setKind] = useState<Kind>("month");
  const [pick, setPick] = useState({ month: today.slice(0, 7), quarter: quarterOfDay(today), year: today.slice(0, 4) });
  const period = pick[kind];
  const q = useQuery({ queryKey: ["sheets", "accounts", "profit", period], queryFn: () => api.get<SeatProfitView>(`/sheets/accounts/profit?period=${period}`) });
  const d = q.data;
  const years = Array.from({ length: 4 }, (_, i) => String(Number(today.slice(0, 4)) + 1 - i));
  const tone = (s: string) => (s.startsWith("-") ? "bad" : "ok");
  return (
    <Card title={t("title")} icon="trend" sub={t("sub")}>
      {d && (
        <div className="kpis sm">
          {(["month", "quarter", "year"] as const).map((k) => (
            <KpiTile key={k} label={t(`now.${k}`)} value={money(d.now[k].net)} sub={t("gross", { v: money(d.now[k].gross) })} icon="trend" tone={tone(d.now[k].net)} />
          ))}
        </div>
      )}
      <div className="row">
        <div className="seg" role="group" aria-label={t("period")}>
          {(["month", "quarter", "year"] as const).map((k) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>{t(`kinds.${k}`)}</button>)}
        </div>
        {kind === "month" && <label className="date-f"><span>{t("kinds.month")}</span><input type="month" value={pick.month} onChange={(e) => e.target.value && setPick({ ...pick, month: e.target.value })} /></label>}
        {kind === "quarter" && <PeriodPicker value={pick.quarter} onChange={(v) => v && setPick({ ...pick, quarter: v })} />}
        {kind === "year" && <label className="date-f"><span>{t("kinds.year")}</span><select value={pick.year} onChange={(e) => setPick({ ...pick, year: e.target.value })}>{years.map((y) => <option key={y} value={y}>{y}</option>)}</select></label>}
      </div>
      <Table head={[t("building"), t("grossCol"), t("netCol"), t("payback")]} empty={q.isPending ? t("loading") : t("none")}
        rows={[
          ...(d?.rows ?? []).map((r) => r.missing.length
            ? [r.label, <span key="m" className="hint">{t("missing", { what: r.missing.map(serverText).join("، ") })}</span>, "", ""]
            : [r.label, money(r.gross), <Chip key="n" tone={tone(r.net)}>{money(r.net)}</Chip>, r.payback ? t("back", { n: r.payback }) : "—"]),
          ...(d?.rows.length ? [[<b key="t">{t("total")}</b>, <b key="g">{money(d.total.gross)}</b>, <b key="n">{money(d.total.net)}</b>, ""]] : []),
        ]} />
      <p className="hint">{t("how")}</p>
    </Card>
  );
}
