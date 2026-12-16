"use client";
import Link from "next/link";
import { useState } from "react";
import { inboxOrder, keepsCompaniesSheet, keepsInventory } from "@places/domain";
import { useMe } from "@/lib/me";
import { useTranslations } from "next-intl";
import { Card, Chip, Icon } from "@/components/ui";
import { dateLocale } from "@/lib/format";
import { MyHandIns } from "@/features/reports/daily";
import { ActivitiesCard } from "@/features/kpis/activities-card";
import { HandoversCard } from "@/features/access/handovers";
import { MyBroadcasts } from "@/features/marketing/broadcast";
import { CompanyProfileLink } from "@/features/marketing/company-profile";
import { UpcomingFunDays } from "@/features/fun-days/fun-days";
import { Inbox, type InboxLine } from "@/components/inbox";
import { openSearch } from "@/components/command-palette";
import { openBellPanel } from "@/components/bell";
import { useBulkLines, useLeadToday, useNewCompanyLines } from "@/features/leads/today";
import { LatestNotifications, useMyNotifications } from "@/features/notifications/latest";
import { MyTeamTasks } from "@/features/inventory/team-tasks";
import { useMissingUnitLines } from "@/features/inventory/today";
import { useFinanceTodo } from "@/features/finance/today";
import { useKpiLines } from "@/features/kpis/today";
import { useLanding } from "@/features/dashboard/use-dashboard";
import { useTodayLines } from "@/features/home/today";
import { ChecklistsCard } from "@/features/home/checklists";
import { PushPrompt } from "@/features/notifications/push";
import { CompanyFilesHome } from "@/features/papers/company-files";
import { DoneDealsHome } from "@/features/marketing/done-deals";
import { AskedCard, ShootsToday } from "@/features/home/asked";
import { useHomePart } from "@/features/home/parts";

/**
 * Home = «مهامي النهارده» (1.22, demo home.js): everything waiting for this person's action now, the late first.
 * Each module gives its own lines (its /home/<module>, in the person's scope); this page only puts them together.
 */
export default function HomePage() {
  const { me, can } = useMe();
  useLanding(); // 14.1: management's first page of a session is their Dashboard
  const t = useTranslations("pages");
  // client 16/12 (Nancy): each block of the page is a part of «home» (features/home/parts.ts); a closed one isn't there
  const block = useHomePart();
  const inbox = !!me && block("secInbox"), asked = block("secAsked"), notes = block("secNotifications");
  const leads = useLeadToday(inbox && can("leads"));
  const bulks = useBulkLines(inbox && can("leads", "approve"));
  const companies = useNewCompanyLines(inbox && keepsCompaniesSheet(me?.roles ?? []));
  const missingUnits = useMissingUnitLines(inbox && keepsInventory({ can })); // 2.20 · the API keeps Manar's and Randa's apart
  const collect = useFinanceTodo(inbox && can("finance", "create")); // 9.19 · the accountant's whole «مستنيك النهارده»
  const kpis = useKpiLines(); // 11.16 · approve / enter / hand in (everyone: the API answers with their own; none with the block closed)
  const others = useTodayLines({ // 0.18 · every other module's lines, each from its /home/<module> with the grant it requires
    tasks: inbox && can("tasks"), tickets: inbox && can("tickets"), contracts: inbox && can("contracts"), procurement: inbox && can("procurement"),
    hr: inbox && can("hr"), marketing: inbox && can("marketing"), deals: inbox && (can("deals") || can("inventory", "approve")),
    papers: inbox && (can("papers", "edit") || can("papers", "approve")), // «المستندات»: what I prepare or approve (client 2/12)
  });
  const unread = useMyNotifications().data?.unread ?? 0;
  const [lateOnly, setLateOnly] = useState(false); // the hero's «متأخر» tile shows only the late lines
  if (!me) return <p className="hint">{t("loading")}</p>;
  const lines: InboxLine[] = !inbox ? [] : inboxOrder([...(leads.data ?? []), ...bulks, ...companies, ...missingUnits, ...collect, ...kpis, ...others]); // each module's lines, the late first
  const urgent = lines.filter((x) => x.tone === "bad").length;
  // a hero tile takes you to the list it counts (client, 16 Nov)
  const goToday = (late: boolean) => { setLateOnly(late); document.getElementById("today")?.scrollIntoView({ behavior: "smooth", block: "start" }); };
  const shown = lateOnly ? lines.filter((x) => x.tone === "bad") : lines;

  return (
    <>
      {block("secSearch") && <Hero name={me.name} total={lines.length} urgent={urgent} unread={unread} canCreateLead={can("leads", "create")}
        onToday={() => goToday(false)} onLate={() => goToday(true)} />}
      <PushPrompt />
      {inbox && <MyHandIns />}
      {asked && <HandoversCard />}
      {block("secBroadcasts") && <MyBroadcasts />}
      {/* client 14/12: the company's files (Market Survey, Agreements, Business Agenda, Proposal…) beside the Company Profile */}
      {block("secCompanyFiles") && <div className="cols wide align-start">
        <CompanyProfileLink />
        <CompanyFilesHome />
      </div>}
      {can("marketing") && block("secDoneDeals") && <DoneDealsHome />}
      {block("secBroadcasts") && <UpcomingFunDays />}
      {inbox && <ActivitiesCard />}
      {inbox && <MyTeamTasks />}
      <div className="cols wide align-start">
        {inbox && <div id="today" className="anchor">
          <Card title={t("home.todayTitle")} icon="check" sub={t(lateOnly ? "home.lateOnlySub" : "home.todaySub")} extra={
            lateOnly ? <button className="btn ghost sm" onClick={() => setLateOnly(false)}><Icon name="x" />{t("home.showAll")}</button>
              : <Chip tone={urgent ? "bad" : "ok"}>{urgent ? t("home.late", { count: urgent }) : t("home.onTime")}</Chip>}>
            {leads.isLoading ? <p className="hint">{t("loading")}</p> : <Inbox lines={shown} />}
          </Card>
        </div>}
        {/* client 2/12: the Checklist sits beside «مهامي النهارده», above the notifications (not at the page's end) */}
        {(asked || notes) && <div className="stack">
          {/* client 14/12: what people asked of me, and today's shoots, first on the side (they ring too) */}
          {asked && <AskedCard />}
          {asked && <ShootsToday />}
          {notes && <ChecklistsCard />}
          {notes && <Card title={t("home.latestNotifications")} icon="bell"><LatestNotifications /></Card>}
        </div>}
      </div>
    </>
  );
}

/** The demo's hero: the date, the greeting, how many things wait (and how many are late), the new notifications. */
function Hero({ name, total, urgent, unread, canCreateLead, onToday, onLate }: {
  name: string; total: number; urgent: number; unread: number; canCreateLead: boolean; onToday: () => void; onLate: () => void;
}) {
  const t = useTranslations("pages.home");
  const now = new Date();
  const hour = Number(now.toLocaleString("en-US", { timeZone: "Africa/Cairo", hour: "numeric", hourCycle: "h23" }));
  const date = now.toLocaleDateString(dateLocale(), { timeZone: "Africa/Cairo", weekday: "long", day: "numeric", month: "long" });
  return (
    <section className="hero">
      <div className="hero-txt">
        <span className="eyebrow">{date}</span>
        <h2>{t(hour < 12 ? "morning" : "evening", { name: name.split(" ")[0] ?? "" })}</h2>
        <p>{total ? <>{t.rich("waiting", { total, b: (c) => <b>{c}</b> })}{urgent ? t.rich("waitingLate", { urgent, b: (c) => <b>{c}</b> }) : null}.</> : t("nothing")}</p>
        <div className="hero-actions">
          {canCreateLead && <Link className="btn" href="/leads?new=1"><Icon name="plus" />{t("newLead")}</Link>}
          <button className="btn ghost" onClick={openSearch}><Icon name="search" />{t("quickSearch")}</button>
        </div>
      </div>
      <div className="hero-stats">
        <button type="button" onClick={onToday}><b className="num">{total}</b><span>{t("statToday")}</span></button>
        <button type="button" className={urgent ? "bad" : ""} onClick={onLate}><b className="num">{urgent}</b><span>{t("statLate")}</span></button>
        <button type="button" onClick={openBellPanel}><b className="num">{unread}</b><span>{t("statUnread")}</span></button>
      </div>
    </section>
  );
}
