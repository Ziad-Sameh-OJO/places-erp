"use client";
import { useQueryClient } from "@tanstack/react-query";
import { DealForm } from "../deals/deal-form";
import { useNewParam } from "@/lib/new-param";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { ExportButton, Icon, Note, Tabs } from "@/components/ui";
import type { DraftKind, LeadKind } from "@places/contracts";
import { useMe } from "@/lib/me";
import { num } from "@/lib/format";
import { SAFWAT_DEALS_CHANNEL, keepsCompaniesSheet, quarterDays } from "@places/domain";
import { PeriodPicker, rangePeriod } from "@/components/period-picker";
import type { LeadQuery } from "./filters";
import { toParams } from "./filters";
import { useSavedFilters } from "@/lib/saved-filters";
import { BulkBar } from "./bulk-bar";
import { useDuration } from "./lead-bits";
import { LeadKpis, StageDashboard, LeadsToolbar, ViewsBar } from "./leads-toolbar";
import { DidYouMean } from "./company-names";
import { LeadsTable } from "./leads-table";
import { LeadsBoard } from "./leads-board";
import { LeadDrawer } from "./lead-drawer";
import { NewLead } from "./new-lead";
import { OperationsQueue } from "./duplicates";
import { BulkNew } from "./bulk";
import { LeadsTrash } from "./bulk-edit";
import Link from "next/link";
import { usePendingCompanies } from "./companies";
import { SentView, useSentCounts } from "./sent";
import { DailyCalls } from "./daily-calls";
import { TagsView, useLeadTags, useTags } from "./lead-tags";
import { DraftAdminAlarm, DraftView } from "./drafts";
import { Fab } from "@/components/blocks";
import { useLeadBoard, useLeadOptions, useLeadSummary, useLeads, useMyCalls, useSettings, useTabCounts } from "./use-leads";
import { ListRequestsModal } from "../inventory/list-requests";

/** The filters a link may set: the toolbar's, minus the tab, the sort and the paging. */
const URL_FILTERS = ["stage", "qualified", "channel", "from", "to", "area", "campaignId", "assignedToId", "teamLeaderId", "propertyType", "type", "company",
  "spaceMin", "spaceMax", "budgetMin", "budgetMax", "duplicated", "createdById", "previousOwnerId", "wentToId", "assignedFrom", "assignedTo", "actionFrom", "actionTo",
  "action", "cancelReason", "visit", "visitFrom", "visitTo"] as const satisfies readonly (keyof LeadQuery)[];

const PAGE = 50;

type ListKind = LeadKind | "safwat" | "doneDeal";
type ExtraTab = DraftKind | "sent" | "tags" | "trash";
/** Client 16/12 (Nancy): every tab of the list is a part of its own; a closed one isn't offered (the API refuses it too). */
const KIND_PART: Record<ListKind, string> = { client: "tabLeads", broker: "tabBrokers", safwat: "tabSafwat", doneDeal: "tabDoneDeal" };
const KINDS: readonly ListKind[] = ["client", "broker", "safwat", "doneDeal"];

/** M-01 · the leads list (demo «العملاء المحتملين»): the tabs, Operations' queue, tiles, saved views, filters, list or Kanban, the SLA note. */
export function LeadsList() {
  const t = useTranslations("leads.list");
  const duration = useDuration();
  const { me, can, part } = useMe();
  // the waiting companies' note leads to «شيت الشركات»: only with that page open for him (client 16/12)
  const keepsSheet = keepsCompaniesSheet(me?.roles ?? []) && part("leads", "companiesSheet"); // comfort only: the API decides (M-01 2.1)
  const pendingCompanies = usePendingCompanies(keepsSheet).data;
  const newCompanies = keepsSheet ? pendingCompanies ?? [] : [];
  const [f, setF] = useState<LeadQuery>({});
  const [chosenMode, setMode] = useState<"list" | "board">("list");
  const kanban = part("leads", "secKanban"); // client 16/12 (Nancy): the board view is a part of the page
  const mode = kanban ? chosenMode : "list";
  const [page, setPage] = useState(1);
  const [chosenKind, setKind] = useState<ListKind>("client"); // the tab; the filters stay when it changes (1.28)
  // client 16/12 (Nancy): the tab picked (or «الليدز» by default) falls back to the first open one; none = no list
  const kinds = KINDS.filter((k) => part("leads", KIND_PART[k]));
  const shownKind = kinds.includes(chosenKind) ? chosenKind : kinds[0] ?? null;
  const kind = shownKind ?? "client";
  // «Safwat Deals» (client 2/12): that channel's leads of both kinds; they're in «الليدز» too.
  // «Done Deal» (client 10/12): the leads at Done Deal, both kinds — they leave «الليدز» for it
  const tab = kind === "safwat" ? { channel: SAFWAT_DEALS_CHANNEL } : kind === "doneDeal" ? { doneDeal: true } : { kind };
  const [open, setOpen] = useState<string | null>(null);
  const [visit, setVisit] = useState<"Visit" | "Meeting" | undefined>(); // the drawer opened by a Kanban drop on Visit / Meeting (1.32)
  const [creating, setCreating] = useState(false);
  const qc = useQueryClient();
  const [dealing, setDealing] = useState(false); // client 14/12: «Done Deal» shortcut — register a deal on any of his leads
  const [bulk, setBulk] = useState(false);
  // 2.32 · demo leads.js: a Team Leader's «اطلب List من الانفنتوري» (who may ask is the API's answer)
  const [lists, setLists] = useState(false);
  // links from the home board and the notifications: «/leads?open=<id>» opens the lead, «/leads?new=1» the form
  const canCreate = can("leads", "create") && part("leads", "btnNew");
  const canImport = can("leads", "import") && part("leads", "btnImport");
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setOpen(q.get("open"));
    if (q.get("companies") === "1") return window.location.replace("/companies"); // older notifications' link (1.20): the sheet has its own page now
    if (q.get("tags") === "1") setDraftTab("tags"); // «طلب Tag» / «اترفض الـ Tag» notifications
    if (q.get("lists") === "1") setLists(true); // «الـ List … جاهزة» (2.32): the button is gone from here (client, 11 Nov), the notification still opens it
    // 14.2 · 14.3: a number on the dashboard opens the list already filtered («?stage=Interested», «?from=…&to=…&qualified=true»,
    // «?channel=Facebook», «?visit=visit&visitFrom=…&visitTo=…»); the API checks every value
    const pre = Object.fromEntries(URL_FILTERS.flatMap((k) => (q.get(k) ? [[k, q.get(k)]] : []))) as LeadQuery;
    if (Object.keys(pre).length) setF(pre);
  }, []);
  // «جديد» from any page (0.16): «?new=1» the form, «?new=bulk» the bulk entry
  useNewParam("1", () => setCreating(true), canCreate);
  useNewParam("bulk", () => setBulk(true), canImport);
  const [draftTab, setDraftTab] = useState<ExtraTab | null>(null);
  const tagsTab = useTags().decides && part("leads", "tabTags"); // «Tags» next to «البروكرز» (client, 11 Nov)
  const tagCounts = useLeadTags(tagsTab).data;
  const sentTab = !!me?.roles.includes("telesales") && part("leads", "tabSent");
  const sentCounts = useSentCounts(sentTab); // «اللي بعتيها» (client, 11 Nov): Telesales only
  const trashTab = can("leads", "delete") && part("leads", "tabTrash");
  // «/leads?draft=admin»: the Draft Admin Alarm on «مهامي النهارده» (1.34) opens that tab (only shown to whom may see it)
  useEffect(() => { const d = new URLSearchParams(window.location.search).get("draft"); if (d === "draft" || d === "admin") setDraftTab(d); }, []);
  // the bulk bar's picks (demo shell.js): whoever may change leads or hand them out; cleared when the list changes
  const [picked, setPicked] = useState<string[]>([]);
  const canPick = (can("leads", "edit") || can("leads", "approve")) && part("leads", "btnBulkAssign", "btnBulkArchive");
  useEffect(() => setPicked([]), [f, page, kind, mode]);
  const period = rangePeriod(f.from, f.to); // 14.12: «السنة والربع» is the «من / لحد» filter set to a whole quarter
  const summary = useLeadSummary(kind === "safwat" || kind === "doneDeal" ? "client" : kind, period, kind === "safwat" ? SAFWAT_DEALS_CHANNEL : undefined);
  const callGoal = part("leads", "secCallGoal");
  const calls = useMyCalls(callGoal).data;
  const options = useLeadOptions();
  const settings = useSettings();
  const saved = useSavedFilters("leads", "places.leads.views"); // before 22 Nov: one list per browser
  // 0.15: a header click sorts every page in the API (back to page 1); not a filter, so saved views don't keep it
  const [sort, setSort] = useState<Pick<LeadQuery, "sort" | "dir">>({});
  const leads = useLeads({ ...f, ...tab, ...sort }, page, PAGE, !!shownKind);
  const board = useLeadBoard({ ...f, ...tab }, mode === "board" && !!shownKind);
  const tabs = useTabCounts(f, kinds.length > 0).data;
  // a filter the API refuses (e.g. «لحد» before «من») says why, instead of quietly keeping the previous results
  const failed = (mode === "board" ? board.error : leads.error)?.message;
  const filter = (next: LeadQuery) => { setF(next); setPage(1); };
  const total = failed ? 0 : mode === "board" && board.data ? board.data.lanes.reduce((n, l) => n + l.total, 0) : leads.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const s = summary.data;
  // prev / next in the drawer walk what's on screen: this page of the list, or the board's cards lane by lane
  const ids = mode === "board" ? (board.data?.lanes ?? []).flatMap((l) => l.items.map((x) => x.id)) : (leads.data?.items ?? []).map((x) => x.id);
  // «Draft» (1.26) and «Draft Admin» (1.27): only for the people «قواعد الليدز» names — the API sends counts, else null.
  // The Draft Admin's count is what still waits for a decision, or all of it once everything was reviewed (demo).
  const draftTabs: [DraftKind, string, number][] = [
    ...(s?.drafts != null ? [["draft", "Taken back", s.drafts] as [DraftKind, string, number]] : []),
    ...(s?.draftAdmin ? [["admin", "Draft Admin", s.draftAdmin.waiting || s.draftAdmin.total] as [DraftKind, string, number]] : []),
  ];
  // 14.6 · «الأرشيف»: the Draft and the Draft Admin together under one tab, each its own tab inside it (the API sends no
  // counts when that tab is closed for him, client 16/12)
  const archiveTab = draftTabs.length > 0 && part("leads", "tabArchive");
  // the tab picked here (or by a link: «?tags=1», «?draft=admin») when it's open; with no list tab open, the first open one
  const extraOpen = (d: ExtraTab) => (d === "sent" ? sentTab : d === "tags" ? tagsTab : d === "trash" ? trashTab : archiveTab && draftTabs.some(([k]) => k === d));
  const firstExtra: ExtraTab | null = tagsTab ? "tags" : archiveTab ? draftTabs[0]![0] : trashTab ? "trash" : sentTab ? "sent" : null;
  const shownDraft = draftTab && extraOpen(draftTab) ? draftTab : shownKind ? null : firstExtra;
  const inArchive = shownDraft === "draft" || shownDraft === "admin";
  const archiveCount = draftTabs.reduce((n, [, , c]) => n + c, 0);
  const kindTab: Record<ListKind, [string, number | undefined]> = { client: [t("leads"), tabs?.client], broker: [t("brokers"), tabs?.broker], safwat: ["Safwat Deals", tabs?.safwat], doneDeal: ["Done Deal", tabs?.doneDeal] };
  const tabRow = (
    <>
      <div className="row">
        <Tabs<ListKind | "archive" | "sent" | "tags" | "trash"> value={inArchive ? "archive" : shownDraft ?? kind} onChange={(k) => {
          const d = k === "archive" || k === "sent" || k === "tags" || k === "trash";
          setDraftTab(k === "archive" ? draftTabs[0]![0] : d ? k : null); if (!d) setKind(k); setPage(1);
        }}
          items={[...kinds.map((k): [ListKind, string, number | undefined] => [k, ...kindTab[k]]), ...(tagsTab ? [["tags", "Tags", (tagCounts?.toDecide || tagCounts?.pending) || undefined] as ["tags", string, number | undefined]] : []), ...(archiveTab ? [["archive", t("archive"), archiveCount || undefined] as ["archive", string, number | undefined]] : []), ...(trashTab ? [["trash", t("trash"), undefined] as ["trash", string, number | undefined]] : []), ...(sentTab ? [["sent", t("sentTab"), sentCounts?.noAnswer || undefined] as ["sent", string, number | undefined]] : [])]} />
      </div>
      {inArchive && <div className="row"><Tabs<DraftKind> value={shownDraft} onChange={setDraftTab} items={draftTabs} /></div>}
    </>
  );
  const drawerAlone = open && <LeadDrawer ids={[]} id={open} onGo={setOpen} onClose={() => setOpen(null)} />;
  if (shownDraft === "sent") return <>{tabRow}<SentView /></>;
  // client 14/12: the Trash beside «Tags»
  if (shownDraft === "trash") return <>{tabRow}<LeadsTrash /></>;
  if (shownDraft === "tags") return <>{tabRow}<TagsView />{drawerAlone}</>;
  if (inArchive) return <>{tabRow}<DraftView key={shownDraft} kind={shownDraft} onOpen={setOpen} />{drawerAlone}</>;
  // client 16/12 (Nancy): every tab of the list closed for him — a lead opened by a link (home, notifications) still opens
  if (!shownKind) return summary.isPending ? null : <><Note>{t("allClosed")}</Note>{drawerAlone}</>;

  return (
    <>
      {tabRow}
      {archiveTab && <DraftAdminAlarm onOpen={() => setDraftTab("admin")} />}
      <OperationsQueue />
      {newCompanies.length > 0 && <Note kind="warn">{t("newCompanies", { count: newCompanies.length })} <Link className="btn sm" href="/companies">{t("openCompanies")}</Link></Note>}
      {callGoal && calls?.goal && calls.today && <DailyCalls calls={{ ...calls, today: calls.today }} />}
      {callGoal && calls?.goal && !calls.today && (
        <Note>{calls.goal.period === "day"
          ? t.rich("callsToday", { count: num(calls.count), target: calls.goal.target, b: (c) => <b>{c}</b> })
          : t.rich("callsWeek", { count: num(calls.count), target: calls.goal.target, b: (c) => <b>{c}</b> })}</Note>
      )}
      <ViewsBar f={f} views={saved.list} onPick={filter} onAdd={saved.add} onRemove={saved.remove} />
      {s && part("leads", "secKpis") && <LeadKpis s={s} f={f} onPick={filter} onReset={() => filter({})} />}
      {s && part("leads", "secStages") && <StageDashboard s={s} f={f} onPick={filter} />}
      <LeadsToolbar f={f} set={filter} settings={settings.data} options={options.data} />
      {!!f.q && <DidYouMean q={f.q} onPick={(q) => filter({ ...f, q })} />}
      <div className="row">
        {kanban && <div className="seg" role="group">
          <button aria-pressed={mode === "list"} title={t("list")} onClick={() => setMode("list")}><Icon name="list" /><span>{t("list")}</span></button>
          <button aria-pressed={mode === "board"} title="Kanban" onClick={() => setMode("board")}><Icon name="board" /><span>Kanban</span></button>
        </div>}
        <span className="hint num">{t("count", { count: total, n: num(total) })}</span>
        <PeriodPicker value={period} all onChange={(p) => filter(p ? { ...f, ...quarterDays(p) } : (Object.fromEntries(Object.entries(f).filter(([k]) => k !== "from" && k !== "to")) as LeadQuery))} />
        <span className="spacer" />
        {canImport && <button className="btn ghost" onClick={() => setBulk(true)}><Icon name="upload" />{t("bulk")}</button>}
        {part("leads", "btnExport") && <ExportButton module="leads" path="/leads/export" query={toParams({ ...f, ...tab, ...sort }, 1, 100)} filename={t("exportFile")} label={t("export")} />}
        {can("deals", "create") && part("leads", "btnDoneDeal") && <button className="btn ghost" onClick={() => setDealing(true)}><Icon name="handshake" />{t("addDoneDeal")}</button>}
        {canCreate && <button className="btn fab-twin" onClick={() => setCreating(true)}><Icon name="plus" />{t("newLead")}</button>}
      </div>
      {failed ? <Note kind="warn">{failed}</Note> : mode === "board"
        ? <LeadsBoard board={board.data} canMove={can("leads", "edit") && part("leads", "btnKanbanDrag")} onOpen={(id) => { setVisit(undefined); setOpen(id); }} onVisit={(id, k) => { setVisit(k); setOpen(id); }} />
        : <LeadsTable leads={leads.data?.items ?? []} onOpen={setOpen} sort={sort} onSort={(by, dir) => { setSort({ sort: by, dir }); setPage(1); }} {...(canPick ? { picked, onPick: setPicked } : {})} />}
      {mode === "list" && picked.length > 0 && <BulkBar ids={picked} onDone={() => setPicked([])} />}
      {creating && <NewLead kind={kind === "safwat" || kind === "doneDeal" ? "client" : kind} onClose={() => setCreating(false)} onOpenLead={(id) => { setCreating(false); setOpen(id); }} />}
      {dealing && <DealForm onClose={() => setDealing(false)} onSaved={() => { setDealing(false); void qc.invalidateQueries({ queryKey: ["leads"] }); }} />}
      {lists && <ListRequestsModal onClose={() => setLists(false)} />}
      {bulk && <BulkNew settings={settings.data} onClose={() => setBulk(false)} />}
      {canCreate && <Fab onClick={() => setCreating(true)} label={t("newLead")} />}
      {open && <LeadDrawer ids={ids} id={open} onGo={setOpen} onClose={() => { setOpen(null); setVisit(undefined); }} visit={visit} />}
      {!failed && mode === "list" && pages > 1 && (
        <div className="row end">
          <button className="btn ghost sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t("prev")}</button>
          <span className="hint">{page} / {pages}</span>
          <button className="btn ghost sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>{t("next")}</button>
        </div>
      )}
      {s && (
        <Note>
          {t("slaTitle")}{s.holidayMode && <> <b>{t("holiday")}</b></>}{t("slaNote", {
            warn: duration(s.holidayMode ? s.slaRules.holidayWarnAfter : s.slaRules.warnAfter),
            pull: duration(s.holidayMode ? s.slaRules.holidayPullAfter : s.slaRules.pullAfter),
          })}
        </Note>
      )}
    </>
  );
}
