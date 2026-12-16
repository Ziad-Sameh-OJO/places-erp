"use client";
import { SendToCalls } from "../calls/send-to-calls";
import { useNewParam } from "@/lib/new-param";
import { useEffect, useState, useRef } from "react";
import { useTranslations } from "next-intl";
import { INVENTORY_MANAGER, UNIT_TYPES, confirmsClose, grantsOwnerData, keepsInventory, marksSold, seesInventoryTiles, seesWebsiteAds } from "@places/domain";
import { UNIT_SORTS, type LeadDetail } from "@places/contracts";
import { WebsiteAdCell } from "./website-ad";
import { Fab, KpiTile } from "@/components/blocks";
import { DateInput, Chip, Empty, ExportButton, Icon, Note, Table, Tabs, useAction, More, useConfirm } from "@/components/ui";
import { api } from "@/lib/api";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useFields, useMe } from "@/lib/me";
import { num, short } from "@/lib/format";
import { TypeChip, cell, columnsFor, type UnitTypeName } from "./unit-bits";
import { UnitDrawer } from "./unit-drawer";
import { UnitForm } from "./unit-form";
import { OwnerUpdateButton } from "./owner-update";
import { UnitImport } from "../imports/unit-import";
import { AreaTabsBar } from "./area-tabs";
import { RentedTabsBar } from "./rented-tabs";
import { TeamTaskModal } from "./team-tasks";
import { InventoryKpis } from "@/features/kpis/kpis-page";
import { ListOfOptionsBar } from "./list-of-options";
import { ListRequestsModal, useListRequests } from "./list-requests";
import { OwnerDataAccess } from "./owner-data-access";
import { PickedClose } from "./rent-dates";
import { type UnitQuery, toParams, useAreaTabs, useRentedTabs, useUnit, useUnitOptions, useUnitSummary, useUnitTabs, useUnits } from "./use-units";
import { serverText } from "@/lib/server-text";
import { SavedFilters } from "@/components/saved-filters";
import { activeCount } from "@/lib/saved-filters";

const PAGE = 50;
const SORTABLE: ReadonlySet<string> = new Set(UNIT_SORTS);
type TypeTab = "all" | "Rent" | "Resale" | "Income" | "Primary" | "closed" | "rented" | "sold";
// client 14/12: «Rented» and «Sold» are tabs of their own («closed» = both, from an older saved filter)
const CLOSED_TABS: readonly TypeTab[] = ["closed", "rented", "sold"];
/**
 * Client 16/12 (Nancy): each tab of the sheet is a part of the page of its own («closed» = Rented and Sold together);
 * the API refuses a closed one. A closed tab isn't there: the sheet opens on the first open one (Primary, shown only
 * once it has units, last).
 */
const SHEET_PART: Record<TypeTab, readonly string[]> = {
  all: ["tabAll"], Rent: ["tabRent"], Resale: ["tabResale"], Income: ["tabIncome"], Primary: ["tabPrimary"], closed: ["tabRented", "tabSold"], rented: ["tabRented"], sold: ["tabSold"],
};
const FIRST_OPEN: readonly TypeTab[] = ["all", "Rent", "Resale", "Income", "rented", "sold", "Primary"];

/**
 * M-03 · مخزون الوحدات (demo inventory.js): the tiles, Rent · Resale · Income in one list with a type tab, the
 * filters, the sheet or the folders (cards), and a unit's drawer. Sales see confirmed units only (Q15, the API).
 */
export function InventoryList() {
  const t = useTranslations("inventory");
  const me = useMe();
  const insider = keepsInventory({ can: me.can });
  // client 16/12 (Nancy): every tab, section and button below is a part of the page of its own, on top of today's checks
  const part = (key: string) => me.part("inventory", key);
  const sheetOpen = (k: TypeTab) => SHEET_PART[k].every(part);
  const [chosen, setTab] = useState<TypeTab>("all");
  const tab: TypeTab = sheetOpen(chosen) ? chosen : FIRST_OPEN.find(sheetOpen) ?? chosen;
  const noTab = !sheetOpen(tab); // every tab closed (or the person not loaded yet): no sheet
  const [f, setF] = useState<UnitQuery>({});
  const [mode, setMode] = useState<"table" | "drive">("table");
  const [page, setPage] = useState(1);
  // M-03 6.1: the units picked for a List of options, kept across pages and filters until cleared
  const [picked, setPicked] = useState<string[]>([]);
  // opened from a lead's drawer: the units picked here make a List of options recorded on that lead (14.9)
  const [forLeadId, setForLeadId] = useState<string | null>(null);
  // the sheet's «List of options» part: picking units for a client, from here or for a lead's drawer
  const listOptions = part("secOptions");
  const forLead = useQuery({ queryKey: ["lead", forLeadId, "brief"], queryFn: () => api.get<LeadDetail>(`/leads/${forLeadId}`), enabled: !!forLeadId && listOptions });
  // the picked units' code and project, kept when the page changes (the List of options names them in its order)
  const seen = useRef(new Map<string, { code: string; project: string; space: number }>());
  const [open, setOpen] = useState<string | null>(null);
  // a notification links to one unit (the close to confirm, Q16)
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("unit")) setOpen(q.get("unit"));
    if (q.get("forLead")) setForLeadId(q.get("forLead")); // the lead drawer's «اعمل List of options» (client 10/12)
    if (q.get("lists")) setLists(true); // «طلب List من …» (2.32)
    if (q.get("missing")) setF({ missing: "true" }); // «مهامي النهارده»: «N وحدة تانية ناقصها بيانات» (2.20)
    const added = (k: string) => /^\d{4}-\d{2}-\d{2}$/.test(q.get(k) ?? "") ? q.get(k)! : undefined; // the dashboard's «وحدات اتضافت»
    const addedFrom = added("addedFrom"), addedTo = added("addedTo");
    if (addedFrom || addedTo) setF({ ...(addedFrom ? { addedFrom } : {}), ...(addedTo ? { addedTo } : {}) });
    const type = q.get("type"); // 14.2 · the dashboard's «For Rent» / «For Sale» numbers open their type's tab
    if (type === "Rent" || type === "Resale" || type === "Income" || type === "Primary") setTab(type);
  }, []);
  const [form, setForm] = useState<"new" | "edit" | null>(null);
  const canNew = me.can("inventory", "create") && part("btnNew");
  useNewParam("1", () => setForm("new"), canNew); // «جديد ← وحدة جديدة» from any page (0.16)
  const [teamTask, setTeamTask] = useState(false);
  // 11.19 «KPIs الفريق»: the Inventory Manager only (demo inventory.js invView)
  const [kpis, setKpis] = useState(false);
  const invManager = !!me.me?.roles.includes(INVENTORY_MANAGER) && part("btnTeamKpis");
  // 2.32 · the inventory team's «طلبات الـ Lists» (who prepares them is the API's answer)
  const [lists, setLists] = useState(false);
  const prepares = useListRequests(me.can("tickets", "view")).data?.canSend;
  const qc = useQueryClient();
  const run = useAction();
  const ask = useConfirm();
  // the rented / sold sheet keeps its own type and dates (M-03 5.2); the other tabs don't use them
  const [closedBy, setClosedBy] = useState<Pick<UnitQuery, "type" | "closedFrom" | "closedTo">>({});
  // 0.15: a header click sorts every page in the API (back to page 1)
  const [sort, setSort] = useState<Pick<UnitQuery, "sort" | "dir">>({});
  const closedTab = CLOSED_TABS.includes(tab);
  const query: UnitQuery = { ...f, ...(closedTab ? { view: tab as "closed" | "rented" | "sold", ...closedBy } : tab !== "all" ? { type: tab as UnitTypeName } : {}) };
  const sorted: UnitQuery = { ...query, ...sort };
  const units = useUnits(sorted, page, PAGE, !noTab);
  const tabs = useUnitTabs(f).data;
  // 2.37 · the tiles are the Inventory Manager's; everyone else opens straight on the sheet (demo render())
  const tiles = seesInventoryTiles(me.me?.roles ?? []) && part("secTiles");
  const s = useUnitSummary(tiles).data;
  const options = useUnitOptions().data;
  const unit = useUnit(open);
  const areaTabs = useAreaTabs(query).data ?? [];
  const rentedTabs = useRentedTabs(query, tab === "rented").data ?? [];
  const rentedTabsAll = useRentedTabs({}, !!form).data ?? []; // the unit form's «Rented tab» pick
  const archive = async (id: string, code: string) => {
    if (!(await ask({ verb: "archive", text: t("list.archiveConfirm", { code }) }))) return;
    void run(async () => {
      await api.del(`/inventory/units/${id}`);
      setOpen(null);
      await Promise.all([qc.invalidateQueries({ queryKey: ["units"] }), qc.invalidateQueries({ queryKey: ["area-tabs"] })]);
    }, t("list.archived", { code }));
  };
  const filter = (next: UnitQuery) => { setF(next); setPage(1); };
  const on = (k: keyof UnitQuery) => (e: { target: { value: string } }) => filter({ ...f, [k]: e.target.value });
  const toggle = (k: "stale" | "divisible" | "missing") => (e: { target: { checked: boolean } }) => filter({ ...f, [k]: e.target.checked ? "true" : undefined });
  const failed = units.error?.message;
  const list = failed ? [] : units.data?.items ?? [];
  useEffect(() => { for (const u of list) seen.current.set(u.id, { code: u.code, project: u.project, space: u.space }); }, [list]);
  const total = failed ? 0 : units.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  // M-09 field permissions: hidden fields have no column and no filter (the API drops such filters too)
  const fields = useFields("inventory");
  // 4.13 · marketing's «Website Ads» right after the code, in view without scrolling (demo pub())
  const marketing = seesWebsiteAds(me.me?.roles ?? []);
  const base = columnsFor(tab === "all" ? "all" : closedTab ? "closed" : (tab as UnitTypeName), insider, t, fields.hidden, !!me.me?.ownerData);
  const at = base.findIndex(([k]) => k === "code") + 1;
  const cols: [string, string][] = marketing && !closedTab ? [...base.slice(0, at), ["webAd", "Website Ads"], ...base.slice(at)] : base;
  const onClosed = (k: keyof typeof closedBy) => (e: { target: { value: string } }) => { setClosedBy({ ...closedBy, [k]: e.target.value || undefined }); setPage(1); };
  // Primary isn't confirmed by the client as a sheet yet: its tab shows once there are Primary units
  const types: [TypeTab, string, number | undefined][] = ([
    ["all", t("list.all"), tabs?.all], ["Rent", "Rent", tabs?.Rent], ["Resale", "Resale", tabs?.Resale], ["Income", "Income", tabs?.Income],
    ...(tabs?.Primary || tab === "Primary" ? [["Primary", "Primary", tabs?.Primary] as [TypeTab, string, number | undefined]] : []),
    ["rented", "Rented", tabs?.rented], ["sold", "Sold", tabs?.sold],
  ] as [TypeTab, string, number | undefined][]).filter(([k]) => sheetOpen(k));
  // the picked units' buttons: the List of options, «ابعت للكولز» (Manar), «اتأجرت / اتباعت» (whoever closes it)
  const toCalls = me.can("inventory", "approve") && part("btnToCalls");
  const closer = !!me.me && part("btnMarkClosed") && (confirmsClose(me.me.roles, "Rent") || marksSold(me.me.roles));
  const pickable = listOptions || toCalls || closer;
  const editBtn = me.can("inventory", "edit") && part("btnEdit");
  const archiveBtn = me.can("inventory", "delete") && part("btnArchive");
  const ownerBtn = me.can("inventory", "edit") && fields.edits("lastOwnerUpdateAt") && part("btnOwnerUpdate");
  const tabsEditable = me.can("inventory", "edit") && part("btnAreaTabs");

  // «فلاتري»: the sheet's tab and the closed units' filters are saved with the rest, so one click brings all of them back
  // (a sheet tab alone is one click already: it's kept only with other filters)
  const filtered = activeCount({ ...f, ...closedBy }) > 0;
  const savedValue = { ...f, sheet: filtered && tab !== "all" ? tab : undefined, closedType: closedBy.type, closedFrom: closedBy.closedFrom, closedTo: closedBy.closedTo };
  const pickSaved = ({ sheet, closedType, closedFrom, closedTo, ...rest }: Record<string, string | undefined>) => {
    setTab((sheet as TypeTab | undefined) ?? "all");
    setClosedBy({ ...(closedType ? { type: closedType as UnitQuery["type"] } : {}), ...(closedFrom ? { closedFrom } : {}), ...(closedTo ? { closedTo } : {}) });
    filter(rest as UnitQuery);
  };
  if (kpis) return <InventoryKpis onBack={() => setKpis(false)} />;
  return (
    <>
      {tiles && <div className="kpis">
        <KpiTile label={t("list.available")} value={s ? num(s.available) : "…"} sub="Rent · Resale · Income" icon="building" />
        <KpiTile label={t("chips.pdfDraft")} value={s ? num(s.pdfDraft) : "…"} sub={t("list.pdfDraftSub")} icon="file" tone="warn" />
        <KpiTile label={t("chips.stale")} value={s ? num(s.stale) : "…"} sub={t("list.staleSub")} icon="clock" tone="bad" onClick={() => filter({ ...f, stale: "true" })} />
        <KpiTile label={t("list.missing")} value={s ? num(s.missing) : "…"} sub={t("list.missingSub")} icon="alert" tone="bad" onClick={() => filter({ ...f, missing: "true" })} />
      </div>}
      <div className="row">
        <Tabs value={tab} onChange={(x) => { setTab(x); setPage(1); if (x !== "rented" && f.rentedTabId) setF({ ...f, rentedTabId: undefined }); }} items={types} />
        <span className="spacer" />
        {/* the secondary actions under «⋯ أكتر», so «وحدة جديدة» stands alone on one line with the tabs */}
        <More>
        {invManager && <button className="btn ghost" onClick={() => setKpis(true)}><Icon name="chart" />{t("list.teamKpis")}</button>}
        {me.can("inventory", "approve") && part("btnTeamTask") && <button className="btn ghost" onClick={() => setTeamTask(true)}><Icon name="check" />{t("list.teamTask")}</button>}
        {prepares && part("btnListRequests") && <button className="btn ghost" onClick={() => setLists(true)}><Icon name="list" />{t("list.listRequests")}</button>}
        {/* 2.28: the sheet as filtered now, every page (the API drops what the reader may not see) */}
        {part("btnExport") && !noTab && <ExportButton module="inventory" path="/inventory/units/export" query={toParams(sorted, 1, PAGE)} filename={t("list.exportFile")} label={t("list.export")} />}
        </More>
        {/* client 14/12: who sees Contact · Number · Agent, and «Upload sheet», out in front next to «وحدة جديدة» */}
        {grantsOwnerData(me.me?.roles ?? []) && part("btnOwnerAccess") && <OwnerDataAccess />}{/* client 29/11 · «مين يشوف بيانات الملاك» */}
        {me.can("inventory", "import") && part("btnImport") && <UnitImport />}{/* 13.1 · 2.38 · demo «استيراد Excel» */}
        {canNew && <button className="btn fab-twin" onClick={() => setForm("new")}><Icon name="plus" />{t("list.newUnit")}</button>}
      </div>
      <SavedFilters page="inventory" value={savedValue} onPick={pickSaved} />
      <div className="toolbar">
        <label className="search"><Icon name="search" /><input type="search" placeholder={(insider || me.me?.ownerData) && fields.shows("ownerName") ? t("list.searchInsider") : t("list.search")} value={f.q ?? ""} onChange={on("q")} aria-label={t("list.searchLabel")} /></label>
        {fields.shows("area") && <select value={f.area ?? ""} onChange={on("area")} aria-label="Area">
          <option value="">{t("list.allAreas")}</option>{options?.areas.map(({ value }) => <option key={value} value={value}>{serverText(value)}</option>)}
        </select>}
        {fields.shows("condition") && <select value={f.condition ?? ""} onChange={on("condition")} aria-label="Condition">
          <option value="">{t("list.allConditions")}</option>{options?.conditions.map(({ value }) => <option key={value} value={value}>{serverText(value)}</option>)}
        </select>}
        {fields.shows("agent") && <select value={f.agentId ?? ""} onChange={on("agentId")} aria-label="Agent">
          <option value="">{t("list.allAgents")}</option>{options?.agents.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>}
        {marketing && <select value={f.websiteAd ?? ""} onChange={on("websiteAd")} aria-label="Website Ads">
          <option value="">{t("webAd.all")}</option><option value="yes">Website Ads: Yes</option><option value="no">Website Ads: No</option>
        </select>}
        {closedTab && <>
          {tab !== "rented" && <select value={closedBy.type ?? ""} onChange={onClosed("type")} aria-label={t("list.closedAs")}>
            <option value="">{t("list.allClosedTypes")}</option>{UNIT_TYPES.filter((x) => tab !== "sold" || x !== "Rent").map((x) => <option key={x} value={x}>{x}</option>)}
          </select>}
          <label className="date-f"><span>{t("list.from")}</span><DateInput value={closedBy.closedFrom ?? ""} max={closedBy.closedTo} onChange={onClosed("closedFrom")} aria-label={t("list.closedFrom")} /></label>
          <label className="date-f"><span>{t("list.to")}</span><DateInput value={closedBy.closedTo ?? ""} min={closedBy.closedFrom} onChange={onClosed("closedTo")} aria-label={t("list.closedTo")} /></label>
        </>}
        {fields.shows("stale") && <label className="tog"><input type="checkbox" checked={!!f.stale} onChange={toggle("stale")} /><span>{t("chips.stale")}</span></label>}
        {fields.shows("divisible") && <label className="tog"><input type="checkbox" checked={!!f.divisible} onChange={toggle("divisible")} /><span>{t("list.divisible")}</span></label>}
        <label className="tog"><input type="checkbox" checked={!!f.missing} onChange={toggle("missing")} /><span>{t("list.missing")}</span></label>
        {(f.addedFrom || f.addedTo) && <button type="button" className="btn ghost sm" onClick={() => filter(Object.fromEntries(Object.entries(f).filter(([k]) => k !== "addedFrom" && k !== "addedTo")) as UnitQuery)} title={t("list.addedClear")}>
          <Icon name="x" />{t("list.added", { from: f.addedFrom ?? "…", to: f.addedTo ?? "…" })}</button>}
        <span className="spacer" />
        <div className="seg" role="group" aria-label={t("list.view")}>
          <button aria-pressed={mode === "table"} title={t("list.sheet")} onClick={() => setMode("table")}><Icon name="list" /><span>{t("list.sheet")}</span></button>
          <button aria-pressed={mode === "drive"} title={t("list.folders")} onClick={() => setMode("drive")}><Icon name="board" /><span>{t("list.folders")}</span></button>
        </div>
      </div>
      {forLead.data && <Note>
        <span>{t("listOfOptions.forLead", { name: forLead.data.name, code: forLead.data.code })}</span>{" "}
        <button type="button" className="btn ghost sm" onClick={() => setForLeadId(null)}>{t("listOfOptions.forLeadCancel")}</button>
      </Note>}
      {noTab ? (me.me ? <Note>{t("list.noTabs")}</Note> : <p className="hint">{t("common.loading")}</p>) : <>
      <div className="row"><span className="hint num">{t("list.count", { count: total })}</span></div>
      {failed ? <Note kind="warn">{failed}</Note> : mode === "drive"
        ? (list.length
          ? <div className="drive">{list.map((u) => (
            <article key={u.id} className="ucard" role="button" tabIndex={0} onClick={() => setOpen(u.id)} onKeyDown={(e) => e.key === "Enter" && setOpen(u.id)}>
              <div className={`u-img u-${u.type}`}>{u.photo ? <img src={u.photo} alt="" loading="lazy" /> : <Icon name="image" />}<span className="mono">{u.code}</span>{u.pdfStatus === "draft" && <Chip tone="warn">PDF draft</Chip>}</div>
              <div className="u-body">
                <b>{u.project}</b>
                <small>{serverText(u.area)} · {t("list.floor", { floor: String(u.floor || "—") })}</small>
                <div className="row"><span className="num u-space">{t("list.meters", { space: num(u.space) })}</span><span className="spacer" /><b className="num">{short(u.totalPrice)}</b></div>
                <div className="row"><TypeChip type={u.type} />{u.divisible && <Chip>{t("chips.divisible")}</Chip>}{u.stale && <Chip tone="bad">{t("list.update")}</Chip>}</div>
              </div>
            </article>
          ))}</div>
          : <Empty text={t("list.empty")} />)
        : <Table className="has-sheets sheet-lines" head={cols.map(([, l]) => l)} rows={list.map((u) => cols.map(([k]) => (k === "webAd" ? <WebsiteAdCell u={u} /> : cell(u, k, t, { folders: part("drawerPhotos") }))))} empty={t("list.empty")} onRow={(i) => setOpen(list[i]!.id)}
          sort={{ keys: cols.map(([k]) => (SORTABLE.has(k) ? k : null)), by: sort.sort, dir: sort.dir, onChange: (by, dir) => { setSort({ sort: by, dir }); setPage(1); } }}
          {...(pickable ? { pick: { ids: list.map((u) => u.id), picked, onChange: setPicked, all: t("listOfOptions.pickAll"), one: (i: number) => t("listOfOptions.pickOne", { code: list[i]!.code }) } } : {})} />}
      </>}
      {/* client 14/12: Manar sends the picked units' owners to a salesperson's Calls */}
      {picked.length > 0 && !forLead.data && toCalls && <SendToCalls kind="units" ids={picked} onDone={() => setPicked([])} />}
      {picked.length > 0 && <ListOfOptionsBar key={forLead.data?.id ?? "-"} ids={picked} units={seen.current} onClear={() => setPicked([])} make={listOptions} forLead={forLead.data ? { id: forLead.data.id, name: forLead.data.name, code: forLead.data.code } : null}  extra={picked.length === 1 && !forLead.data && list.some((u) => u.id === picked[0]) ? <PickedClose u={list.find((u) => u.id === picked[0])!} onDone={() => setPicked([])} /> : null}/>}
      {tab === "rented" && !noTab && <RentedTabsBar tabs={rentedTabs} value={f.rentedTabId} onChange={(rentedTabId) => filter({ ...f, rentedTabId })} editable={tabsEditable} areas={(options?.areas ?? []).filter((a) => a.active).map((a) => a.value)} />}
      {tab !== "rented" && !noTab && fields.shows("space") && <AreaTabsBar tabs={areaTabs} value={f.tabId} onChange={(tabId) => filter({ ...f, tabId })} editable={tabsEditable} />}
      {!failed && pages > 1 && (
        <div className="row end">
          <button className="btn ghost sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t("common.prev")}</button>
          <span className="hint">{page} / {pages}</span>
          <button className="btn ghost sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>{t("common.next")}</button>
        </div>
      )}
      <p className="hint">{t("list.hint")}</p>
      {open && <UnitDrawer ids={list.map((u) => u.id)} id={open} insider={insider} canConfirm={me.can("inventory", "approve") && part("btnPdfConfirm")} unit={unit.data} error={unit.error} onGo={setOpen} onClose={() => setOpen(null)}
        {...(me.can("inventory", "edit") && part("btnComplete") ? { onComplete: () => setForm("edit") } : {})}
        actions={unit.data && (editBtn || archiveBtn || ownerBtn) && (
          <div className="row">
            {editBtn && <button className="btn ghost" onClick={() => setForm("edit")}>{t("list.edit")}</button>}
            {archiveBtn && <button className="btn ghost" onClick={() => archive(unit.data!.id, unit.data!.code)}><Icon name="x" />{t("list.archive")}</button>}
            {ownerBtn && <OwnerUpdateButton u={unit.data} />}
          </div>
        )} />}
      {form && <UnitForm unit={form === "edit" ? unit.data : undefined} options={options} tabs={areaTabs} rentedTabs={rentedTabsAll} onClose={() => setForm(null)}
        onSaved={(id) => { setForm(null); setOpen(id); }} />}
      {lists && part("btnListRequests") && <ListRequestsModal onClose={() => setLists(false)} />}
      {teamTask && <TeamTaskModal units={list} onClose={() => setTeamTask(false)} />}
      {canNew && !picked.length && <Fab onClick={() => setForm("new")} label={t("list.newUnit")} />}
    </>
  );
}
