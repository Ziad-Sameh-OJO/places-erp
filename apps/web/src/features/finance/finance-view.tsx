"use client";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Note, Tabs } from "@/components/ui";
import { useMe } from "@/lib/me";
import { Bills } from "./bills";
import { Claims, claimsWaiting, useClaims } from "./claims";
import { Budget } from "./budget";
import { Cash } from "./cash";
import { ChartTree } from "./chart-tree";
import { Custody } from "./custody";
import { CostCenter } from "./cost-center";
import { Collections } from "@/features/contracts/contracts-view";
import { Dashboard, type FinanceTab } from "./dashboard";
import { Journal } from "./journal";
import { Payroll } from "./payroll";
import { Tcrs } from "./tcrs";
import { BalanceSheet, IncomeStatement } from "./statements";
import { useBills, useBudget } from "./use-finance";

const TABS: readonly FinanceTab[] = ["dash", "cash", "custody", "journal", "bills", "claims", "pnl", "bs", "budget", "collections", "cost", "tcrs", "payroll", "tree"];
/** Client 16/12 (Nancy): each tab can be closed on its own («الصلاحيات»); the API refuses what's only behind a closed tab. */
const TAB_PART: Record<FinanceTab, string> = {
  dash: "tabDashboard", cash: "tabCash", custody: "tabAdvances", journal: "tabJournal", bills: "tabBills", claims: "tabClaims", pnl: "tabIncome",
  bs: "tabBalance", budget: "tabBudget", collections: "tabCollections", cost: "tabCostCenter", tcrs: "tabTcrs", payroll: "tabPayroll", tree: "tabAccounts",
};

/** M-07 · المالية: the demo's tabs that are built so far (9.1 · 9.2 · 9.3 · 9.4 · 9.5 · 9.7 · 9.8 · 9.9 · 9.10 · 9.11 · 9.13 · 9.14 · 9.16 · 9.17). */
export function FinanceView() {
  const t = useTranslations("finance.tabs");
  const { me, part } = useMe();
  const [tab, setTab] = useState<FinanceTab>("dash");
  const open = (k: FinanceTab) => part("finance", TAB_PART[k]);
  // a closed tab, or the default one when it's closed, falls back to the first open one
  const shown = open(tab) ? tab : TABS.find(open);
  const bills = useBills(open("bills")), budget = useBudget(open("budget")), claims = useClaims("open", open("claims")); // the badges
  const go = (t: FinanceTab) => { setTab(t); window.scrollTo({ top: 0 }); };
  // 9.19: a «مستنيك النهارده» line on the home page links to /finance?tab=… — open on that tab
  useEffect(() => { const t = new URLSearchParams(window.location.search).get("tab"); if (t && TABS.includes(t as FinanceTab)) setTab(t as FinanceTab); }, []);
  if (!shown) return me ? <Note kind="warn">{t("allClosed")}</Note> : null;
  const body = { dash: <Dashboard go={go} />, cash: <Cash />, custody: <Custody />, journal: <Journal />, bills: <Bills />, claims: <Claims />, pnl: <IncomeStatement />, bs: <BalanceSheet />, budget: <Budget />, collections: <Collections finance />, cost: <CostCenter />, tcrs: <Tcrs />, payroll: <Payroll />, tree: <ChartTree /> }[shown];
  return (
    <>
      <Tabs<FinanceTab> value={shown} onChange={go} items={([
        ["dash", t("dash")], ["cash", t("cash")], ["custody", t("custody")], ["journal", t("journal")],
        ["bills", t("bills"), bills.data?.due || undefined], ["claims", t("claims"), claimsWaiting(claims.data) || undefined], ["pnl", t("pnl")], ["bs", t("bs")],
        ["budget", t("budget"), budget.data?.totals.alerts || undefined], ["collections", t("collections")], ["cost", t("cost")], ["tcrs", t("tcrs")], ["payroll", t("payroll")], ["tree", t("tree")],
      ] as [FinanceTab, string, (number | undefined)?][]).filter(([k]) => open(k))} />
      {body}
    </>
  );
}
