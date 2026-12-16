"use client";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Note, Tabs } from "@/components/ui";
import { AttendanceHistory, AttendanceToday, WeeklyDelay } from "./attendance";
import { Deductions } from "./deductions";
import { Employees } from "./employees";
import { EmployeeBox, IdealEmployee } from "./ideal";
import { LeaveBalances, Leaves } from "./leaves";
import { PeopleCare } from "./people-care";
import { Insurance } from "./insurance";
import { CareerPath } from "./career";
import { OneOnOnes, useSeesEmployeeFile } from "./employee-file";
import { Improvement, Warnings } from "./warnings";
import { useMe } from "@/lib/me";

type Tab = "att" | "history" | "delay" | "leaves" | "balances" | "care" | "saving" | "ideal" | "box" | "emps" | "ones" | "career" | "insurance" | "warnings" | "improve";
const TABS: readonly Tab[] = ["att", "history", "delay", "leaves", "balances", "care", "saving", "ideal", "box", "emps", "ones", "career", "insurance", "warnings", "improve"];
/** Client 16/12 (Nancy): each tab is a part of its own (PARTS.hr; «التاريخ» and Weekly Delay share one, as the ideal employee and its Box do). The API refuses a closed tab's data. */
const TAB_PART: Record<Tab, string> = {
  att: "tabToday", history: "tabHistory", delay: "tabHistory", leaves: "tabLeaves", balances: "tabBalances", care: "tabPenalties", saving: "tabSavings",
  ideal: "tabIdeal", box: "tabIdeal", emps: "tabEmployees", ones: "tabCoverage", career: "tabCareer", insurance: "tabInsurance", warnings: "tabWarnings", improve: "tabPip",
};

/** M-05 · الموارد البشرية: the demo's tabs that are built (7.1 · 7.2 · 7.5 · 7.6 · 7.7 · 7.8 · 7.9 · 7.10 · 7.12). */
export function HrView() {
  const t = useTranslations("hr");
  const [tab, setTab] = useState<Tab>("att");
  const { me, can, part } = useMe();
  const ones = useSeesEmployeeFile(); // the 1-to-1 coverage and report: HR and the admins
  // «بحث سريع» (0.17) opens an employee's file: «/hr?employee=<id>» lands on «الموظفين»
  // «مهامي النهارده» (0.18) opens a tab: «/hr?tab=leaves» · «/hr?tab=att»
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("employee")) setTab("emps");
    else if (TABS.includes(q.get("tab") as Tab)) setTab(q.get("tab") as Tab);
  }, []);
  const items = ([["att", t("tabs.att")], ["history", t("tabs.history")], ["delay", "Weekly Delay"], ["leaves", t("tabs.leaves")], ["balances", t("tabs.balances")], ["care", t("tabs.care")], ["saving", t("tabs.saving")], ["ideal", t("tabs.ideal")], ["box", t("tabs.box")], ["emps", t("tabs.emps")], ...(ones ? [["ones", t("employeeFile.tabOnes")] as [Tab, string]] : []), ["career", t("career.tab")], ["insurance", t("insurance.tab")], ...(can("hr", "edit") ? [["warnings", t("warnings.tab")] as [Tab, string]] : []), ...(can("hr", "approve") ? [["improve", t("improvement.tab")] as [Tab, string]] : [])] as [Tab, string][])
    .filter(([k]) => part("hr", TAB_PART[k]));
  // the tab asked for (a click, «?tab=», «?employee=») when it's offered to him; otherwise the first one that is
  const shown: Tab | null = items.some(([k]) => k === tab) ? tab : items[0]?.[0] ?? null;
  if (!shown) return me ? <Note kind="warn">{t("tabsClosed")}</Note> : null;
  return (
    <>
      <Tabs<Tab> value={shown} onChange={setTab} items={items} />
      {shown === "att" ? <AttendanceToday /> : shown === "history" ? <AttendanceHistory /> : shown === "delay" ? <WeeklyDelay /> : shown === "leaves" ? <Leaves /> : shown === "balances" ? <LeaveBalances /> : shown === "care" ? <PeopleCare /> : shown === "saving" ? <Deductions /> : shown === "ideal" ? <IdealEmployee /> : shown === "box" ? <EmployeeBox /> : shown === "ones" ? <OneOnOnes /> : shown === "career" ? <CareerPath /> : shown === "insurance" ? <Insurance /> : shown === "warnings" ? <Warnings /> : shown === "improve" ? <Improvement /> : <Employees />}
    </>
  );
}
