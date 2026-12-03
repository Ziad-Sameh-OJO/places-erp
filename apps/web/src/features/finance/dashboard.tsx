"use client";
import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { AccruedLine, AccruedView, PeriodView } from "@places/contracts";
import { fullDay } from "@/lib/format";
import { Card, Chip, Empty, Icon, Modal, Table } from "@/components/ui";
import { KpiTile } from "@/components/blocks";
import type { IconName } from "@places/ui";
import { api } from "@/lib/api";
import { useFields, useMe } from "@/lib/me";
import { money, short } from "./money";
import { serverText } from "@/lib/server-text";
import { useAccrued, useCash, useIncome } from "./use-finance";
import { LedgerModal } from "./ledger-modal";
import { useFinanceTodo } from "./today";
import { fromDecimal, toDecimal } from "@places/domain";
import { useSafeBalance } from "./safe-balance";

export type FinanceTab = "dash" | "cash" | "custody" | "journal" | "bills" | "claims" | "pnl" | "bs" | "budget" | "cost" | "tcrs" | "payroll" | "tree";
interface Todo { tone: "warn" | "bad"; icon: IconName; title: string; sub: string; tab?: FinanceTab; href?: string; btn: string }

/**
 * 9.4 · داشبورد المالية (M-07 5.1 + the client's request): «مستنيك النهارده» on top (the same items as the home page),
 * net profit to date and its stages from the same numbers as the income statement (9.7), the safes and banks, and the
 * employees' advances (a click shows each balance).
 */
export function Dashboard({ go }: { go: (t: FinanceTab) => void }) {
  const t = useTranslations("finance");
  const safe = useSafeBalance(); // client 2/12: «خزنة الدولار» in dollars
  const { can } = useMe();
  const lines = useFinanceTodo(can("finance", "create"));
  const year = useIncome("year"), cash = useCash();
  const periods = useQuery({ queryKey: ["finance", "periods"], queryFn: () => api.get<PeriodView[]>("/finance/periods") });
  const [advances, setAdvances] = useState(false);
  const [ledger, setLedger] = useState<string | null>(null);
  const accrued = useAccrued(), [showAccrued, setShowAccrued] = useState(false);
  // M-09: a hidden amount comes blank, so what's summed here stays blank too (and the waterfall goes)
  const showsMoney = useFields("finance").shows("amount");
  const d = (n: number) => (showsMoney ? toDecimal(n) : ""); // piasters
  if (!year.data || !cash.data) return <Empty text={t("common.loading")} icon="clock" />;
  const p = year.data, c = cash.data;
  // 9.19: the same lines as the home page; a finance tab opens in place, anything else (a deal) by its link
  const todo: Todo[] = lines.map((x) => {
    const inTab = x.href.startsWith("/finance?tab=") ? (x.href.slice("/finance?tab=".length) as FinanceTab) : undefined;
    return { tone: x.tone === "bad" ? "bad" : "warn", icon: x.icon, title: x.title, sub: x.sub, btn: x.button, ...(inTab ? { tab: inTab } : { href: x.href }) };
  });
  const pi = (s: string) => (s ? fromDecimal(s) : 0); // a hidden amount (M-09) comes blank
  const sa = pi(p.selling) + pi(p.admin) + pi(p.other), ao = pi(p.admin) + pi(p.other);
  const wf: [string, number, "acc" | "bad" | "ok"][] = [[t("dash.wf.revenue"), pi(p.revenue), "acc"], [t("dash.wf.direct"), -pi(p.direct), "bad"], [t("dash.wf.selling"), -pi(p.selling), "bad"], [t("dash.wf.admin"), -ao, "bad"], [t("dash.wf.net"), pi(p.net), "ok"]];
  const max = Math.max(1, ...wf.map(([, v]) => Math.abs(v)));
  const total = c.accounts.reduce((s, a) => s + fromDecimal(a.balance), 0), adv = c.advances.reduce((s, h) => s + fromDecimal(h.balance), 0); // piasters, never floats
  return (
    <>
      {todo.length > 0 && (
        <Card title={t("dash.todoTitle")} icon="check" sub={t("dash.todoSub")} className="attn" extra={<Chip tone="warn">{todo.length}</Chip>}>
          <ul className="inbox">{todo.map((x, i) => (
            <li key={i} className={x.tone}>{x.href
              ? <Link className="ib-row" href={x.href}><Row x={x} /></Link>
              : <button type="button" className="ib-row" onClick={() => x.tab && go(x.tab)}><Row x={x} /></button>}</li>
          ))}</ul>
        </Card>
      )}
      <div className="kpis">
        <KpiTile label={t("dash.netToDate")} value={money(p.net)} sub={t("dash.netSub")} icon="trend" tone="ok" onClick={() => go("pnl")} />
        <KpiTile label={t("dash.wf.revenue")} value={money(p.revenue)} sub={serverText(p.label)} icon="handshake" onClick={() => go("pnl")} />
        <KpiTile label={t("dash.sellingAdmin")} value={money(d(sa))} sub={t("dash.sellingAdminSub", { selling: short(p.selling), admin: short(d(ao)) })} icon="wallet" tone="warn" onClick={() => go("pnl")} />
        <KpiTile label={t("common.employeeAdvances")} value={money(showsMoney ? toDecimal(adv) : "")} sub={t("dash.advancesSub")} icon="users" onClick={() => setAdvances(true)} />
        {accrued.data && <KpiTile label={t("dash.accrued")} value={money(accrued.data.balance)} sub={t("dash.accruedSub", { date: fullDay(accrued.data.asOf) })} icon="clock" tone="bad" onClick={() => setShowAccrued(true)} />}
      </div>
      <div className="cols wide">
        {showsMoney && <Card title={t("dash.wfTitle")} icon="chart" sub={t("dash.wfSub")}>
          <div className="waterfall">{wf.map(([l, v, tone]) => (
            <div key={l} className="wf"><span>{l}</span><div className={`wf-bar ${tone}`} style={{ width: `${(Math.abs(v) / max) * 100}%` }} /><b className="num">{short(toDecimal(v))}</b></div>
          ))}</div>
        </Card>}
        <Card title={t("dash.safesTitle")} icon="bank" extra={<Chip tone="acc">{money(showsMoney ? toDecimal(total) : "")}</Chip>}>
          {c.accounts.map((a) => (
            <div key={a.id} className="acct click" onClick={() => setLedger(a.id)}><Icon name={a.kind === "treasury" ? "wallet" : "bank"} /><span className="spacer">{serverText(a.name)}<small>{a.code}</small></span>{safe.node(a)}</div>
          ))}
          <button className="btn ghost" onClick={() => setAdvances(true)}><Icon name="users" />{t("common.employeeAdvances")} · {money(showsMoney ? toDecimal(adv) : "")}</button>
        </Card>
      </div>
      {periods.data && <div className="kpis sm">{periods.data.slice(-3).map((x) => <KpiTile key={x.month} label={serverText(x.label)} value={serverText(x.statusLabel)} sub={x.status === "open" ? t("dash.periodOpen") : t("dash.periodClosed")} icon={x.status === "open" ? "clock" : "lock"} tone={x.status === "open" ? "warn" : "ok"} />)}</div>}
      {advances && (
        <Modal title={t("common.employeeAdvances")} onClose={() => setAdvances(false)}>
          <Table head={[t("common.code"), t("common.employee"), t("dash.owesNow")]} empty={t("common.noAdvances")} onRow={(i) => { setAdvances(false); setLedger(c.advances[i]!.accountId); }}
            rows={c.advances.map((h) => [<span key="c" className="mono">{h.code}</span>, h.name, money(h.balance)])} />
        </Modal>
      )}
      {showAccrued && accrued.data && (
        <Modal title={t("dash.accruedTitle")} onClose={() => setShowAccrued(false)}>
          <p className="hint">{t("dash.accruedAsOf", { date: fullDay(accrued.data.asOf) })}</p>
          {accrued.data.groups.length ? accrued.data.groups.map((g) => <AccruedGroup key={g.id} g={g} open={(id) => { setShowAccrued(false); setLedger(id); }} />) : <Empty text={t("dash.accruedNone")} icon="check" />}
          <div className="acct"><b className="spacer">{t("dash.accrued")}</b><b className="num">{money(accrued.data.balance)}</b></div>
        </Modal>
      )}
      {ledger && <LedgerModal id={ledger} onClose={() => setLedger(null)} />}
    </>
  );
}

/** «التحليلي» of one 211 sub-account (same look as the balance sheet's): its people under it, or the account itself, each opens its statement. */
function AccruedGroup({ g, open }: { g: AccruedView["groups"][number]; open: (id: string) => void }) {
  const line = (x: AccruedLine, sub: boolean) => (
    <div key={x.id} className={`acct click${sub ? " sub" : ""}`} onClick={() => open(x.id)}><span className="spacer"><span className="mono hint">{x.code}</span> {serverText(x.name)} <span className="hint"><Icon name="search" /></span></span>{sub ? <span className="num">{money(x.balance)}</span> : <b className="num">{money(x.balance)}</b>}</div>
  );
  if (!g.items.length) return line(g, false);
  return (
    <details className="bs-acct"><summary className="acct"><span className="spacer"><span className="mono hint">{g.code}</span> {serverText(g.name)}</span><b className="num">{money(g.balance)}</b></summary>
      {g.items.map((x) => line(x, true))}
    </details>
  );
}

/** One line of the finance to-do, shaped like «مهامي النهارده» (the whole row opens it). */
function Row({ x }: { x: { icon: Parameters<typeof Icon>[0]["name"]; title: string; sub: string; btn: string } }) {
  return <><span className="ib-ico"><Icon name={x.icon} /></span><span className="ib-txt"><b>{x.title}</b><small>{x.sub}</small></span><span className="ib-act">{x.btn}</span></>;
}
