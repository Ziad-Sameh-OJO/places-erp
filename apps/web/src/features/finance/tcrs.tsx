"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { TcrReport } from "@places/contracts";
import { localDate } from "@places/domain";
import { KpiTile } from "@/components/blocks";
import { Chip, DateInput, Empty, ExportButton, Icon, Note, Table } from "@/components/ui";
import { api } from "@/lib/api";
import { useFields, useMe } from "@/lib/me";
import { num } from "@/lib/format";
import { DealDrawer } from "../deals/deal-drawer";
import { useDealSheetRow } from "../deals/use-deals";
import { money } from "./money";

type Filters = Partial<Record<"from" | "to" | "salesId" | "q" | "signed" | "paid", string>>;
const TONE = { paid: "ok", partial: "warn", none: "" } as const;

/** client 2/12 «عايزين مكان ريبورتات للـ TCRs اللي طلعت»: every TCR issued, filtered, with totals and a line per salesperson. */
export function Tcrs() {
  const t = useTranslations("finance.tcrs");
  const tc = useTranslations("finance.common");
  const { part } = useMe(); // client 16/12 (Nancy): «التصدير» is a part of its own
  const fields = useFields("finance"); // M-09: a hidden «المبلغ» has no money columns or totals
  const [f, setF] = useState<Filters>({});
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const params = new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]);
  const qs = params.toString();
  const q = useQuery({ queryKey: ["finance", "tcrs", qs, page], queryFn: () => api.get<TcrReport>(`/finance/tcrs?${qs}${qs ? "&" : ""}page=${page}`) });
  const deal = useDealSheetRow(open, true).data?.items[0];
  const set = (k: keyof Filters) => (e: { target: { value: string } }) => { setPage(1); setF((x) => ({ ...x, [k]: e.target.value })); };
  const sel = (k: keyof Filters, opts: [string, string][], label: string) => (
    <select value={f[k] ?? ""} onChange={set(k)} aria-label={label}><option value="">{label}</option>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
  );
  const m = fields.shows("amount"), v = q.data;
  const head = [t("code"), tc("date"), t("deal"), t("sales"), ...(m ? [t("amount"), t("share"), t("commission")] : []), t("signed"), ...(m ? [t("paid"), t("remaining")] : []), ""];
  return (
    <>
      <div className="toolbar">
        <input type="search" placeholder={t("search")} onChange={set("q")} />
        {sel("salesId", (v?.options.sales ?? []).map((p) => [p.id, p.name]), t("allSales"))}
        {sel("signed", [["all", t("signedAll")], ["waiting", t("signedWaiting")]], t("anySigned"))}
        {sel("paid", [["paid", t("state.paid")], ["none", t("state.none")], ["partial", t("state.partial")]], t("anyPaid"))}
        <label className="date-f"><span>{tc("from")}</span><DateInput value={f.from ?? ""} onChange={set("from")} /></label>
        <label className="date-f"><span>{tc("until")}</span><DateInput value={f.to ?? ""} onChange={set("to")} /></label>
        <span className="spacer" />
        {part("finance", "btnExport") && <ExportButton module="finance" path="/finance/tcrs/export" query={params} filename={t("file")} label={tc("exportExcel")} />}
      </div>
      {q.error && <Note kind="warn">{q.error.message}</Note>}
      {!v ? !q.error && <Empty text={tc("loading")} icon="clock" /> : <>
        <div className="kpis">
          <KpiTile label={t("count")} value={num(v.totals.count)} icon="file" />
          {m && <>
            <KpiTile label={t("collections")} value={money(v.totals.amount)} icon="wallet" />
            <KpiTile label={t("commission")} value={money(v.totals.commission)} icon="trend" />
            <KpiTile label={t("paid")} value={money(v.totals.paid)} icon="check" tone="ok" />
            <KpiTile label={t("remaining")} value={money(v.totals.remaining)} icon="clock" tone="warn" />
          </>}
        </div>
        <Table head={head} empty={t("empty")} onRow={(i) => setOpen(v.items[i]!.dealId)}
          rows={v.items.map((r) => [
            <b key="c" className="mono">{r.code}</b>, r.date,
            <span key="d"><span className="mono">{r.deal}</span> · {r.company}<span className="sub">{r.unit} · {r.side === "owner" ? "Owner" : "Client"}</span></span>,
            r.people.map((p) => p.name).join(tc("listSep")),
            ...(m ? [<span key="a" className="n">{money(r.amount)}</span>, <span key="s" className="n">{money(r.share)}{r.pct != null && <span className="sub">{r.pct}%</span>}</span>, <b key="k" className="n">{money(r.commission)}</b>] : []),
            <span key="g">{r.people.map((p) => <Chip key={p.id} tone={p.signedAt ? "ok" : "warn"} plain>{p.signedAt ? t("signedBy", { name: p.name, date: localDate(new Date(p.signedAt)) }) : t("waitingFor", { name: p.name })}</Chip>)}</span>,
            ...(m ? [<span key="p" className="n">{money(r.paid)}</span>, <span key="r" className="n"><Chip tone={TONE[r.state]} plain>{t(`state.${r.state}`)}</Chip> {money(r.remaining)}</span>] : []),
            <a key="f" className="btn ghost sm" href={`/api/v1/deals/${r.dealId}/tcrs/${r.id}/pdf`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}><Icon name="file" />PDF</a>,
          ])} />
        {v.total > v.pageSize && <div className="row">
          <button className="btn ghost sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>{tc("prev")}</button>
          <span className="hint">{tc("pageOf", { page: String(page), pages: String(Math.ceil(v.total / v.pageSize)) })}</span>
          <button className="btn ghost sm" disabled={page * v.pageSize >= v.total} onClick={() => setPage(page + 1)}>{tc("next")}</button>
        </div>}
        {v.bySales.length > 0 && <Note>{v.bySales.map((s) => (
          <div key={s.id}><b>{s.name}</b>: {t("perSales", { count: s.count })}{m && <> · {t("commission")} {money(s.commission)} · {t("remaining")} {money(s.remaining)}</>}</div>
        ))}</Note>}
      </>}
      {open && deal && <DealDrawer d={deal} onClose={() => setOpen(null)} />}
    </>
  );
}
