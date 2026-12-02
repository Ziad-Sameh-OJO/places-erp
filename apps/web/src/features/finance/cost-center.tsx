"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { type CostCenterView, type Settings } from "@places/contracts";
import { DateInput, Card, Empty, Note, onFormSubmit, Table, useAction } from "@/components/ui";
import { api } from "@/lib/api";
import { useMe } from "@/lib/me";
import { serverText } from "@/lib/server-text";
import { money } from "./money";

type Filters = Partial<Record<"channel" | "salesId" | "area" | "campaignId" | "from" | "to", string>>;

/**
 * M-07 9.10 · «Cost Center» (demo cost()): each collected deal, the campaign's spend it carries (÷ the campaign's
 * Qualified leads, Q40), its commissions and what's left; by platform on top. Below, 9.6's commission rates.
 */
export function CostCenter() {
  const t = useTranslations("finance");
  const [f, setF] = useState<Filters>({});
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]).toString();
  const q = useQuery({ queryKey: ["finance", "cost-center", qs], queryFn: () => api.get<CostCenterView>(`/finance/cost-center${qs ? `?${qs}` : ""}`) });
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => api.get<Settings>("/settings") });
  const set = (k: keyof Filters) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const sel = (k: keyof Filters, all: string, opts: [string, string][], label: string) => (
    <select value={f[k] ?? ""} onChange={set(k)} aria-label={label}><option value="">{all}</option>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
  );
  const s = settings.data, v = q.data;
  const max = Math.max(1, ...(v?.byChannel ?? []).map((c) => Number(c.marketing)));
  return (
    <>
      <div className="toolbar">
        {sel("channel", t("cost.allChannels"), (s?.channels ?? []).map(({ value }) => [value, value]), t("cost.channel"))}
        {sel("campaignId", t("cost.allCampaigns"), (v?.options.campaigns ?? []).map((c) => [c.id, c.name]), t("cost.campaign"))}
        {sel("salesId", t("cost.allSales"), (v?.options.sales ?? []).map((p) => [p.id, p.name]), t("cost.sales"))}
        {sel("area", t("cost.allAreas"), (s?.areas ?? []).map(({ value }) => [value, serverText(value)]), t("cost.area"))}
        <label className="date-f"><span>{t("common.from")}</span><DateInput value={f.from ?? ""} onChange={set("from")} /></label>
        <label className="date-f"><span>{t("common.until")}</span><DateInput value={f.to ?? ""} onChange={set("to")} /></label>
      </div>
      {!v ? <Empty text={t("common.loading")} icon="clock" /> : <>
        <Card title={t("cost.byChannelTitle")} icon="chart">
          {v.byChannel.length ? <div className="hbars">
            {v.byChannel.map((c) => (
              <div className="hb" key={c.channel}>
                <span className="hb-l">{c.channel}<small>{t("cost.revenueOf", { amount: money(c.revenue) })}</small></span>
                <div className="bar"><i style={{ width: `${(Number(c.marketing) / max) * 100}%` }} /></div>
                <span className="hb-v">{money(c.marketing)}</span>
              </div>
            ))}
          </div> : <Empty text={t("cost.emptyChannels")} />}
        </Card>
        <Table head={[t("cost.deal"), t("cost.channelCampaign"), t("cost.sales"), t("cost.area"), t("cost.revenue"), t("cost.marketing"), t("cost.commission"), t("cost.net")]}
          rows={v.rows.map((r) => [
            <span key="c" className="mono">{r.code}</span>, <span key="ch">{r.channel}<span className="sub">{r.campaign ?? "—"}</span></span>, r.sales.join(t("common.listSep")), r.area ? serverText(r.area) : "—",
            <span key="r" className="n">{money(r.revenue)}</span>, <span key="m" className="n">{money(r.marketing)}</span>, <span key="k" className="n">{money(r.commission)}</span>, <b key="t" className="n">{money(r.net)}</b>,
          ])} />
        <Note>{t("cost.note")}</Note>
      </>}
      {s && <Rates s={s} />}
    </>
  );
}

/**
 * 9.6 (needs-client): the Super Admin's rates — operations (the demo's 5%) and, client 2/12, Nancy's % of every NET —
 * and the «فلوس لله» % finance picks from on a collection (finance / the Office Manager edit that list).
 */
function Rates({ s }: { s: Settings }) {
  const t = useTranslations("finance");
  const { canSet } = useMe();
  const run = useAction();
  const qc = useQueryClient();
  const ed = canSet("opsCommissionPct"), edCharity = canSet("charityPcts");
  const save = (f: FormData) => run(async () => {
    if (ed) {
      await api.put("/settings/opsCommissionPct", { value: Number(f.get("ops")) });
      await api.put("/settings/officeManagerPct", { value: Number(f.get("om")) });
    }
    if (edCharity) await api.put("/settings/charityPcts", { value: String(f.get("charity") ?? "").split(/[،,\s]+/).filter(Boolean).map(Number) });
    await qc.invalidateQueries({ queryKey: ["settings"] });
    await qc.invalidateQueries({ queryKey: ["deals", "collect-form"] });
  }, t("cost.ratesSaved"));
  return (
    <Card title={t("cost.ratesTitle")} icon="wallet" sub={t("cost.ratesSub")}>
      <form className="row" onSubmit={onFormSubmit(save)}>
        <label className="date-f"><span>{t("cost.ops")}</span><input name="ops" type="number" min={0} max={100} step="any" defaultValue={s.opsCommissionPct} disabled={!ed} style={{ width: 80 }} />%</label>
        <label className="date-f"><span>{t("cost.om")}</span><input name="om" type="number" min={0} max={100} step="any" defaultValue={s.officeManagerPct} disabled={!ed} style={{ width: 80 }} />%</label>
        <label className="date-f"><span>{t("cost.charity")}</span><input name="charity" defaultValue={(s.charityPcts ?? []).join("، ")} disabled={!edCharity} style={{ width: 120 }} />%</label>
        {(ed || edCharity) && <button className="btn ghost sm">{t("common.save")}</button>}
      </form>
    </Card>
  );
}
