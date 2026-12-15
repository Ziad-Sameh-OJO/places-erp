"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import type { CampaignRow } from "@places/contracts";
import { Card, Chip, Empty, Table } from "@/components/ui";
import { day, money, num } from "@/lib/format";
import { serverText } from "@/lib/server-text";
import { useCampaigns } from "@/features/marketing/use-campaigns";

/** A campaign's figures side by side; null = hidden from this person (M-09) or nothing to divide by. */
interface Figures { days: number; budget: number | null; spent: number | null; units: number; leads: number; qualified: number; rate: number | null; cpl: number | null; cpq: number | null }
const figures = (c: CampaignRow): Figures => {
  const spent = c.spent === "" ? null : Number(c.spent), budget = c.budget === "" ? null : Number(c.budget);
  return {
    days: c.days, budget, spent, units: c.units.length, leads: c.leads, qualified: c.qualified,
    rate: c.leads ? Math.round((c.qualified / c.leads) * 100) : null,
    cpl: c.costPerLead ? Number(c.costPerLead) : null,
    cpq: spent != null && c.qualified ? spent / c.qualified : null,
  };
};
/** The campaign to compare with by default: the one before it (the same channel first), e.g. last week's. */
function previous(list: CampaignRow[], c: CampaignRow | undefined): CampaignRow | undefined {
  if (!c) return undefined;
  const before = list.filter((x) => x.id !== c.id && x.startsOn <= c.startsOn).sort((a, b) => b.startsOn.localeCompare(a.startsOn));
  return before.find((x) => x.channel === c.channel) ?? before[0];
}

/**
 * client 14/12 (Rahma's dashboard): first every campaign running now, then two campaigns compared side by side — the
 * budget so far, what was spent, the inventory units it targets, the leads, Qualified and what each one cost.
 */
export function CampaignsOverview() {
  const t = useTranslations("dashboard.campaigns");
  const q = useCampaigns();
  const list = (q.data ?? []).slice().sort((a, b) => b.startsOn.localeCompare(a.startsOn));
  const live = list.filter((c) => c.live);
  const [newId, setNewId] = useState<string>("");
  const [oldId, setOldId] = useState<string>("");
  if (!q.data) return <Card title={t("live")} icon="trend"><Empty text={t("loading")} icon="clock" /></Card>;
  const fresh = list.find((c) => c.id === newId) ?? live[0] ?? list[0];
  const old = list.find((c) => c.id === oldId && c.id !== fresh?.id) ?? previous(list, fresh);
  const m = (v: number | null) => (v == null ? "—" : money(String(Math.round(v))));
  const n = (v: number | null) => (v == null ? "—" : num(v));
  const rows: [string, (f: Figures) => number | null, (v: number | null) => string, "up" | "down"][] = [
    [t("days"), (f) => f.days, n, "up"], [t("budget"), (f) => f.budget, m, "up"], [t("spent"), (f) => f.spent, m, "up"],
    [t("units"), (f) => f.units, n, "up"], [t("leads"), (f) => f.leads, n, "up"], [t("qualified"), (f) => f.qualified, n, "up"],
    [t("rate"), (f) => f.rate, (v) => (v == null ? "—" : `${v}%`), "up"], [t("cpl"), (f) => f.cpl, m, "down"], [t("cpq"), (f) => f.cpq, m, "down"],
  ];
  const a = old ? figures(old) : null, b = fresh ? figures(fresh) : null;
  // the change from the old one to the new one, green when it's better (more leads, a lower cost per lead…)
  const change = (get: (f: Figures) => number | null, good: "up" | "down") => {
    const x = a ? get(a) : null, y = b ? get(b) : null;
    if (x == null || y == null || x === y) return <span className="hint">—</span>;
    const pct = x ? Math.round(((y - x) / Math.abs(x)) * 100) : null;
    const better = good === "up" ? y > x : y < x;
    return <Chip tone={better ? "ok" : "bad"}>{y > x ? "▲" : "▼"} {pct == null ? "" : `${Math.abs(pct)}%`}</Chip>;
  };
  const pick = (value: string, set: (v: string) => void, label: string) => (
    <select value={value} onChange={(e) => set(e.target.value)} aria-label={label}>
      {list.map((c) => <option key={c.id} value={c.id}>{c.name} · {day(c.startsOn)}{c.live ? ` · ${t("running")}` : ""}</option>)}
    </select>
  );
  return (
    <>
      <Card title={t("live")} icon="trend" sub={t("liveSub", { count: live.length })}>
        {!live.length ? <Empty text={t("noneLive")} icon="trend" />
          : <Table head={[t("campaign"), t("channel"), t("days"), t("budget"), t("spent"), t("units"), t("leads"), t("qualified"), t("cpl")]} rows={live.map((c) => {
            const f = figures(c);
            return [<b key="n">{c.name}</b>, serverText(c.channel), n(f.days), m(f.budget), m(f.spent), n(f.units), n(f.leads), n(f.qualified), m(f.cpl)];
          })} />}
      </Card>
      {list.length > 1 && fresh && <Card title={t("compare")} icon="trend" sub={t("compareSub")}>
        <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
          <label className="field"><span>{t("old")}</span>{pick(old?.id ?? "", setOldId, t("old"))}</label>
          <label className="field"><span>{t("new")}</span>{pick(fresh.id, setNewId, t("new"))}</label>
        </div>
        <Table head={["", old?.name ?? "—", fresh.name, t("change")]} rows={rows.map(([label, get, show, good]) => [
          <b key="l">{label}</b>, a ? show(get(a)) : "—", b ? show(get(b)) : "—", <span key="c">{change(get, good)}</span>,
        ])} />
      </Card>}
    </>
  );
}
