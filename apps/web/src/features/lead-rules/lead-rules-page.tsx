"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Note, Tabs } from "@/components/ui";
import { useMe } from "@/lib/me";
import { RoutingTab } from "./routing-tab";
import { RulesTabs, type RulesTab } from "./rules-tabs";

type Tab = "routing" | RulesTab;
/** Client 16/12 (Nancy): every tab of the page is a permission of its own (PARTS «settings»); the API checks the same. */
const TAB_PART: Record<Tab, string> = { routing: "tabRouting", sla: "tabSla", na: "tabNoAnswer", draft: "tabTakenBack", visit: "tabShowing", close: "tabClosing" };

/** Demo «قواعد الليدز والتوزيع» (module «settings»): the routing (1.12) and every timing and person responsible (1.29). */
export function LeadRulesPage() {
  const t = useTranslations("leadRules.page");
  const { me, can, part } = useMe();
  const [picked, setTab] = useState<Tab>("routing");
  const all: [Tab, string][] = [["routing", t("routing")], ["sla", t("sla")], ["na", "No Answer"], ["draft", "Taken back"], ["visit", t("visit")], ["close", t("close")]];
  // client 16/12: only the open tabs; a closed one falls back to the first open
  const items = all.filter(([k]) => part("settings", TAB_PART[k]));
  const tab = items.some(([k]) => k === picked) ? picked : items[0]?.[0];
  if (!tab) return me ? <Note>{t("noTabs")}</Note> : null;
  // …and the edits are two parts of their own: the routing (and today's rotation), and the rules with their times
  const editRouting = can("settings", "edit") && part("settings", "btnEditRouting");
  const editRules = can("settings", "edit") && part("settings", "btnEditRules");
  return (
    <>
      <Tabs value={tab} onChange={setTab} items={items} />
      {tab === "routing" ? <RoutingTab editable={editRouting} /> : <>{!editRules && <Note>{t("viewOnly")}</Note>}<RulesTabs tab={tab} editable={editRules} /></>}
    </>
  );
}
