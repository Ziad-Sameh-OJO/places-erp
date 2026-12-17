"use client";
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { AccruedLine, AccruedView, PeriodView } from "@places/contracts";
import { amount, egp, fullDay, moneyIn, usd as usdLabel } from "@/lib/format";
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
import { fromDecimal, toDecimal, USD_SAFE_ACCOUNT } from "@places/domain";
import { useSafeBalance } from "./safe-balance";

export type FinanceTab = "dash" | "cash" | "custody" | "journal" | "bills" | "claims" | "pnl" | "bs" | "budget" | "collections" | "cost" | "tcrs" | "payroll" | "tree";
interface Todo { tone: "warn" | "bad"; icon: IconName; title: string; sub: string; tab?: FinanceTab; href?: string; btn: string }

/** The to-do shows this many lines until «عرض الكل». */
const TODO_FIRST = 5;

/**
 * A tile's amount on one line (client 3/12: «12,290,000» on a line and «ج.م» alone on the next); on a phone millions
 * read «12.3M», the full amount on hover. A hidden amount (M-09, "") stays «—».
 */
function TileMoney({ s, currency = "EGP" }: { s: string; currency?: "EGP" | "USD" }): ReactNode {
  if (s === "") return "—";
  const full = moneyIn(s, currency);
  // the full amount where it fits; «12.3M» on a phone's half-width tile (modern.css swaps them)
  const n = Math.abs(Number(s)) >= 1e6 ? <><span className="m-full">{amount(s)}</span><span className="m-short">{short(s)}</span></> : amount(s);
  return <span className="tile-money" title={full}>{n} <span className="cur">{currency === "USD" ? usdLabel() : egp()}</span></span>;
}

/**
 * 9.4 · داشبورد المالية (M-07 5.1 + the client's requests). Client 3/12 «الترتيب مش حلو»: grouped by what the accountant
 * does, most important first — the money now (cash, the USD safe, accrued expenses, advances); what waits for them beside
 * the safes and banks that hold money; the year's profit beside its waterfall (same numbers as the income statement, 9.7);
 * then the last three periods in one line. The same layout on /dashboard for finance roles.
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
  const [allTodo, setAllTodo] = useState(false), [zeros, setZeros] = useState(false);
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
  const total = c.accounts.reduce((s, a) => s + pi(a.balance), 0), adv = c.advances.reduce((s, h) => s + pi(h.balance), 0); // piasters, never floats
  // the safes with money first, biggest on top; the empty ones behind a toggle (all of them while amounts are hidden: nothing to sort by)
  const held = showsMoney ? c.accounts.filter((a) => pi(a.balance) !== 0).sort((a, b) => pi(b.balance) - pi(a.balance)) : c.accounts;
  const empty = c.accounts.filter((a) => !held.includes(a));
  const usdSafe = c.accounts.find((a) => a.code === USD_SAFE_ACCOUNT);
  const shownTodo = allTodo ? todo : todo.slice(0, TODO_FIRST);
  const acct = (a: (typeof c.accounts)[number]) => (
    <button type="button" key={a.id} className="acct click" onClick={() => setLedger(a.id)}><Icon name={a.kind === "treasury" ? "wallet" : "bank"} /><span className="spacer">{serverText(a.name)}<small>{a.code}</small></span>{safe.node(a)}</button>
  );
  return (
    <div className="fin-dash">
      <h3 className="fin-sec">{t("dash.secNow")}</h3>
      <div className="kpis fin-tiles">
        <KpiTile label={t("dash.cashTotal")} value={<TileMoney s={d(total)} />} sub={t("dash.cashTotalSub", { n: held.length })} icon="bank" onClick={() => go("cash")} />
        {usdSafe && <KpiTile label={t("dash.usdSafe")} value={<TileMoney s={showsMoney ? safe.usd ?? "" : ""} currency="USD" />} sub={t("usd.bookValue", { amount: money(usdSafe.balance) })} icon="wallet" onClick={() => setLedger(usdSafe.id)} />}
        {accrued.data && <KpiTile label={t("dash.accrued")} value={<TileMoney s={accrued.data.balance} />} sub={t("dash.accruedSub", { date: fullDay(accrued.data.asOf) })} icon="clock" tone="bad" onClick={() => setShowAccrued(true)} />}
        <KpiTile label={t("common.employeeAdvances")} value={<TileMoney s={d(adv)} />} sub={t("dash.advancesSub")} icon="users" onClick={() => setAdvances(true)} />
      </div>

      <div className="cols wide align-start">
        <Card title={t("dash.todoTitle")} icon="check" sub={t("dash.todoSub")} className={todo.length ? "attn" : ""} extra={todo.length > 0 && <Chip tone="warn">{todo.length}</Chip>}>
          {todo.length ? <ul className="inbox">{shownTodo.map((x, i) => (
            <li key={i} className={x.tone}>{x.href
              ? <Link className="ib-row" href={x.href}><Row x={x} /></Link>
              : <button type="button" className="ib-row" onClick={() => x.tab && go(x.tab)}><Row x={x} /></button>}</li>
          ))}</ul> : <Empty text={t("dash.todoNone")} icon="check" />}
          {todo.length > TODO_FIRST && <button type="button" className="btn ghost sm fin-more" onClick={() => setAllTodo(!allTodo)}>{allTodo ? t("dash.showLess") : t("dash.showAll", { n: todo.length })}</button>}
        </Card>
        <Card title={t("dash.safesTitle")} icon="bank" extra={<Chip tone="acc">{money(d(total))}</Chip>}>
          <div className="fin-accts">{held.map(acct)}{zeros && empty.map(acct)}</div>
          {empty.length > 0 && <button type="button" className="btn ghost sm fin-more" onClick={() => setZeros(!zeros)}>{zeros ? t("dash.zeroHide") : t("dash.zeroMore", { n: empty.length })}</button>}
        </Card>
      </div>

      <h3 className="fin-sec">{t("dash.secProfit")} <small>{serverText(p.label)}</small></h3>
      <div className="cols wide align-start fin-profit">
        {showsMoney && <Card title={t("dash.wfTitle")} icon="chart" sub={t("dash.wfSub")}>
          <div className="waterfall">{wf.map(([l, v, tone]) => (
            <div key={l} className="wf"><span>{l}</span><div className={`wf-bar ${tone}`} style={{ width: `${(Math.abs(v) / max) * 100}%` }} /><b className="num">{short(toDecimal(v))}</b></div>
          ))}</div>
        </Card>}
        <div className="kpis sm fin-tiles fin-stack">
          <KpiTile label={t("dash.netToDate")} value={<TileMoney s={p.net} />} sub={t("dash.netSub")} icon="trend" tone="ok" onClick={() => go("pnl")} />
          <KpiTile label={t("dash.wf.revenue")} value={<TileMoney s={p.revenue} />} sub={serverText(p.label)} icon="handshake" onClick={() => go("pnl")} />
          <KpiTile label={t("dash.sellingAdmin")} value={<TileMoney s={d(sa)} />} sub={t("dash.sellingAdminSub", { selling: short(p.selling), admin: short(d(ao)) })} icon="wallet" tone="warn" onClick={() => go("pnl")} />
        </div>
      </div>

      {periods.data && periods.data.length > 0 && (
        <div className="fin-periods">
          <span className="hint">{t("dash.periods")}</span>
          {periods.data.slice(-3).map((x) => <Chip key={x.month} tone={x.status === "open" ? "warn" : "ok"}><Icon name={x.status === "open" ? "clock" : "lock"} /> {serverText(x.label)} · {serverText(x.statusLabel)}</Chip>)}
        </div>
      )}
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
    </div>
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
