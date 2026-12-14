"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import type { TlYearEnd } from "@places/contracts";
import { Card, Empty, Note, Table } from "@/components/ui";
import { api } from "@/lib/api";
import { money } from "./money";

/**
 * Client 14/12 (Ahmed Ashraf): a TL is paid at their team's tier so far on each collection; on 31/12 the year is
 * settled at the tier the team reached for the whole year — what's still owed after what they got along the way.
 */
export function TlYearEndCard() {
  const t = useTranslations("finance.tlYear");
  const now = Number(new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }).slice(0, 4));
  const [year, setYear] = useState(now);
  const q = useQuery({ queryKey: ["deals", "tl-year", year], queryFn: () => api.get<TlYearEnd>(`/deals/tl-year?year=${year}`) });
  const v = q.data;
  return (
    <Card title={t("title")} icon="trend" sub={t("sub")}
      extra={<select className="input" style={{ width: "auto" }} value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label={t("year")}>
        {[now, now - 1, now - 2].map((y) => <option key={y} value={y}>{y}</option>)}
      </select>}>
      {!v ? <Empty text={q.error ? q.error.message : t("loading")} icon="clock" /> : !v.ready ? <Note>{t("notYet", { year: v.year })}</Note> : (
        <Table head={[t("tl"), t("goal"), t("achieved"), t("pct"), t("base"), t("paid"), t("owed"), t("due")]} empty={t("empty")}
          rows={v.rows.map((r) => [
            <b key="n">{r.name}</b>, money(r.goal), `${money(r.achieved)} · ${r.achievedPercent}%`, `${r.pct}%`, money(r.base), money(r.paid), money(r.owed),
            <b key="d">{Number(r.due) ? money(r.due) : "—"}</b>,
          ])} />
      )}
    </Card>
  );
}
