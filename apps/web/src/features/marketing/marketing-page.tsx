"use client";
import { newParam } from "@/lib/new-param";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Note, Tabs } from "@/components/ui";
import { useMe } from "@/lib/me";
import { Broadcast, useBroadcasts } from "./broadcast";
import { Campaigns } from "./campaigns";
import { ContentPlan } from "./content-plan";
import { Dashboard } from "./dashboard";
import { DoneDeals, useMarketingDeals } from "./done-deals";
import { NewUnits, useNewUnits } from "./new-units";
import { useCampaigns } from "./use-campaigns";

type Tab = "dash" | "camps" | "content" | "broadcast" | "units" | "deals";
const TABS: readonly Tab[] = ["dash", "camps", "content", "broadcast", "units", "deals"];
/** Client 16/12 (Nancy): each tab is a part of its own (PARTS.marketing); the API refuses a closed tab's data. */
const TAB_PART: Record<Tab, string> = { dash: "tabDashboard", camps: "tabCampaigns", content: "tabContent", broadcast: "tabBroadcast", units: "tabNewUnits", deals: "tabDeals" };

/** M-04 · التسويق (demo marketing.js): dashboard (4.6), campaigns (4.5), Content plan (4.7), Broadcast (4.8), new units (4.4), Done Deals (4.9). */
export function MarketingPage() {
  const t = useTranslations("marketing.tabs");
  const { me, part } = useMe();
  const [tab, setTab] = useState<Tab>("dash");
  const opens = (x: Tab) => part("marketing", TAB_PART[x]);
  // the tab asked for (by a click, a link's ?tab= or «جديد») when it's open; otherwise the first open one
  const shown: Tab | null = opens(tab) ? tab : TABS.find(opens) ?? null;
  // the counts on the tabs: only for the tabs he has
  const campaigns = useCampaigns(opens("camps")).data;
  const units = useNewUnits(opens("units")).data;
  const broadcasts = useBroadcasts(opens("broadcast")).data;
  const deals = useMarketingDeals(1, opens("deals")).data;
  // a Reminder links to /marketing?tab=content, a Live Alert to ?tab=units, a Done Deal alarm to ?tab=deals
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("tab"), n = newParam();
    if (TABS.includes(q as Tab)) setTab(q as Tab);
    if (n === "campaign" || n === "post") setTab(n === "post" ? "content" : "camps"); // «جديد» (0.16): the tab, then its form opens
  }, []);
  return (
    <>
      {shown && (
        <div className="row">
          <Tabs value={shown} onChange={setTab} items={([
            ["dash", "Dashboard"], ["camps", t("camps"), campaigns?.length], ["content", "Content plan"],
            ["broadcast", "Broadcast", broadcasts?.items.length], ["units", t("units"), units?.length], ["deals", t("deals"), deals?.total],
          ] as [Tab, string, number?][]).filter(([k]) => opens(k))} />
        </div>
      )}
      {me && !shown && <Note kind="warn">{t("allClosed")}</Note>}
      {shown === "dash" && <Dashboard />}
      {shown === "camps" && <Campaigns />}
      {shown === "content" && <ContentPlan />}
      {shown === "broadcast" && <Broadcast />}
      {shown === "units" && <NewUnits />}
      {shown === "deals" && <DoneDeals />}
    </>
  );
}
