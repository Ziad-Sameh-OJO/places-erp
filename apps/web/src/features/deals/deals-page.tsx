"use client";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { Achievements, DealSheetRow } from "@places/contracts";
import { Kanban, KpiTile } from "@/components/blocks";
import { Card, Chip, Empty, ExportButton, Icon, Note, Table, Tabs, More } from "@/components/ui";
import { day, money, num, short } from "@/lib/format";
import { useFields, useMe } from "@/lib/me";
import { serverText } from "@/lib/server-text";
import { DealDrawer } from "./deal-drawer";
import { PeriodPicker } from "@/components/period-picker";
import { LANES, ST_TONE, monthOf, names, sellerNames, onSheet, useAchievements, useDealSheet, useDealSheetRow } from "./use-deals";
import { fromDecimal, localDate, toDecimal, unitName } from "@places/domain";

type Tab = "me" | "board" | "sheet" | "split" | "achv";
/** Client 16/12 (Nancy): every tab of the page is a permission of its own (PARTS «deals»). */
const TAB_PART: Record<Tab, string> = { me: "tabMine", board: "tabBoard", sheet: "tabSheet", split: "tabDetails", achv: "tabAchievements" };
const pct = (a: string, b: string) => (Number(b) > 0 ? Math.min(100, (Number(a) / Number(b)) * 100) : 0);
const Bar = ({ p, tone = "" }: { p: number; tone?: string }) => <div className={`bar ${tone}`}><i style={{ width: `${p}%` }} /></div>;

/**
 * M-02 · الصفقات (demo deals.js): «لوحة الإيرادات» on top, then the Done Deals board, the done-deals sheet, «تفاصيل
 * الصفقات» per salesperson, Achievements and «إنجازاتي». What each person sees is the API's scope. No «سجّل صفقة» here
 * (client 2/12: «مش عايزة خانة صفقات يضيف صفقة من حتة تانية»): a deal is made only from its lead, by setting Done Deal.
 */
export function DealsPage() {
  const tr = useTranslations("deals");
  const { me, part } = useMe();
  const isSales = !!me?.roles.includes("sales");
  const [tab, setTab] = useState<Tab | null>(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [period, setPeriod] = useState(""); // 14.12: "" = every deal
  const sheet = useDealSheet(period);
  const fields = useFields("deals"); // M-09: what the role doesn't see has no tile, column or tab
  // a notification links to /deals?open=…
  // the dashboard's «Done Deals» opens the deals closed in its period («?from=…&to=…», Cairo days), shown as a chip
  const [range, setRange] = useState<{ from?: string; to?: string }>({});
  useEffect(() => {
    const q = new URLSearchParams(window.location.search), d = (k: string) => (/^\d{4}-\d{2}-\d{2}$/.test(q.get(k) ?? "") ? q.get(k)! : undefined);
    if (q.get("open")) setOpen(q.get("open"));
    const from = d("from"), to = d("to");
    if (from || to) setRange({ ...(from ? { from } : {}), ...(to ? { to } : {}) });
  }, []);
  const inRange = (closedAt: string) => { const x = localDate(new Date(closedAt)); return (!range.from || x >= range.from) && (!range.to || x <= range.to); };
  const items = (sheet.data?.items ?? []).filter((d) => inRange(d.closedAt));
  const tot = sheet.data?.totals;
  // a link to a deal outside the loaded period / rows fetches that deal alone
  const loaded = sheet.data?.items.find((d) => d.id === open);
  const one = useDealSheetRow(open, !!sheet.data && !loaded);
  const openRow = loaded ?? one.data?.items[0];
  // client 16/12 (Nancy): only the tabs open for him; the default (or a closed pick) falls back to the first open one
  const tabs = ([[isSales, "me", tr("tabs.me")], [true, "board", "Done Deals board"], [true, "sheet", tr("tabs.sheet")], [fields.shows("shares"), "split", tr("tabs.split")], [true, "achv", "Achievements"]] satisfies [boolean, Tab, string][])
    .filter(([shown, k]) => shown && part("deals", TAB_PART[k])).map(([, k, label]): [Tab, string] => [k, label]);
  const want = tab ?? (isSales ? "me" : "board");
  const t: Tab | undefined = tabs.some(([k]) => k === want) ? want : tabs[0]?.[0];

  return (
    <>
      {/* client 16/12: the number tiles are a part of their own (the API leaves their totals empty when closed) */}
      {part("deals", "secTiles") && <div className="kpis">
        {fields.shows("collected") && <KpiTile label={tr("kpis.net")} value={tot ? money(tot.collected) : "…"} sub={tot ? tr("kpis.netSub", { count: tot.deals, n: num(tot.deals) }) : ""} icon="handshake" />}
        {fields.shows("expected") && <KpiTile label={tr("kpis.expected")} value={tot ? money(tot.expected) : "…"} sub={tot && fields.shows("collected") ? tr("kpis.expectedSub", { pct: String(Math.round(pct(tot.collected, tot.expected))) }) : ""} icon="wallet" tone="ok" />}
        {fields.shows("remaining") && <KpiTile label={tr("kpis.remaining")} value={tot ? money(tot.remaining) : "…"} sub={tr("kpis.remainingSub")} icon="clock" tone="warn" />}
        {fields.shows("commission") && <KpiTile label={tr("kpis.commission")} value={tot ? money(tot.commission) : "…"} sub={tr("kpis.commissionSub")} icon="trend" />}
      </div>}
      <div className="row">
        {t && <Tabs value={t} onChange={setTab} items={tabs} />}
        <span className="spacer" />
        {(range.from || range.to) && <button type="button" className="btn ghost sm" onClick={() => setRange({})} title={tr("rangeClear")}>
          <Icon name="x" />{tr("range", { from: range.from ?? "…", to: range.to ?? "…" })}</button>}
        <PeriodPicker value={period} onChange={setPeriod} all bare />
        <More>
        {/* the list as it is filtered on screen: the sheet tab is the deals on the sheet with its search */}
        {part("deals", "btnExport") && <ExportButton module="deals" path="/deals/export" filename={tr("export.file")} label={tr("export.label")}
          query={new URLSearchParams(t === "sheet" ? { sheet: "1", ...(q.trim() ? { q: q.trim() } : {}) } : {})} />}
        {/* «تفاصيل الصفقات» as Excel: its tab's data, so its tab must be open too (the API checks both) */}
        {part("deals", "btnExport") && part("deals", "tabDetails") && <ExportButton module="deals" path="/deals/split/export" filename={tr("export.splitFile")} label={tr("export.splitLabel")} />}
        </More>
      </div>
      {me && !t && <Note>{tr("noTabs")}</Note>}
      {sheet.error && <Note kind="warn">{sheet.error.message}</Note>}
      {open && one.data && !openRow && <Note kind="warn">{tr("notFound")}</Note>}
      {!sheet.data && !sheet.error && t && <Empty text={tr("loading")} icon="clock" />}
      {sheet.data && t === "board" && (
        <Kanban itemKey={(d) => d.id} onOpen={(d) => setOpen(d.id)}
          lanes={LANES.map((s) => ({ key: s, title: s, tone: ST_TONE[s], items: items.filter((d) => d.status === s) }))}
          card={(d) => (
            <>
              {/* client 14/12: the client and his company · the project, space and type · the total and what's collected ·
                  Buyer, Seller · when it closed and its last step */}
              <div className="row"><b className="spacer">{d.client ?? d.company}{d.clientCompany && <span className="hint"> · {d.clientCompany}</span>}</b>{d.offTarget && <Chip tone="bad">Alarm</Chip>}{d.sellers.some((s) => !s.approved) && <Chip tone="warn">{tr("board.sellerWaiting")}</Chip>}</div>
              <span className="hint">{[fields.shows("location") ? d.location : "", fields.shows("space") && d.space ? `${num(d.space)} m²` : "", fields.shows("type") ? d.type : ""].filter(Boolean).join(" · ") || unitName({ code: d.unitCode })}</span>
              {fields.shows("expected") && <b className="num">{money(toDecimal(fromDecimal(d.commissionOwner) + fromDecimal(d.commissionClient)))}</b>}
              {fields.shows("expected") && fields.shows("collected") && <>
                <Bar p={pct(d.collected, toDecimal(fromDecimal(d.commissionOwner) + fromDecimal(d.commissionClient)))} tone={fromDecimal(d.remaining) > 0 ? "warn" : ""} />
                <span className="hint num">{fromDecimal(d.collected) <= 0 ? tr("board.notCollected") : fromDecimal(d.remaining) > 0 ? tr("board.collectedPart", { got: money(d.collected), left: money(d.remaining) }) : tr("board.collectedAll", { got: money(d.collected) })}</span>
              </>}
              <span className="hint">Buyer: {names(d.buyers)}</span>
              {/* client 2/12: the Seller on the card too, once Manar set him (a waiting one has no name for the others) */}
              <span className="hint">Seller: {d.sellerSide || d.sellers.some((s) => s.name) ? sellerNames(d) : "—"}</span>
              <div className="row"><span className="hint spacer">{tr("board.closedOn", { day: day(d.closedAt) })}</span>
                {d.lastAction.kind !== "closed" && <span className="hint">{tr(`board.last.${d.lastAction.kind}`)} · {day(d.lastAction.at)}</span>}</div>
            </>
          )} />
      )}
      {sheet.data && t === "sheet" && <Sheet rows={items.filter((d) => onSheet(d.status))} q={q} setQ={setQ} onOpen={setOpen} />}
      {sheet.data && t === "split" && fields.shows("shares") && <Split rows={items} onOpen={setOpen} />}
      {(t === "achv" || t === "me") && <Board mine={t === "me"} />}
      {openRow && <DealDrawer d={openRow} onClose={() => setOpen(null)} />}
    </>
  );
}

/** The client's «admin done deal 2026» sheet, column for column. */
function Sheet({ rows, q, setQ, onOpen }: { rows: DealSheetRow[]; q: string; setQ: (v: string) => void; onOpen: (id: string) => void }) {
  const t = useTranslations("deals");
  const needle = q.trim().toLowerCase();
  const fields = useFields("deals");
  // client 14/12 (Ahmed Ashraf): one employee picked — only their deals, with what they took and what entered their target
  const [person, setPerson] = useState("");
  const people = [...new Map(rows.flatMap((d) => d.shares.map((x) => [x.salesId, x.name] as const))).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const mineOf = (d: DealSheetRow) => d.shares.filter((x) => x.salesId === person);
  const shown = rows.filter((d) => (!needle || [d.company, d.code, d.unitCode, d.location, names(d.buyers), sellerNames(d)].join(" ").toLowerCase().includes(needle)) && (!person || mineOf(d).length > 0));
  const sum = (f: (x: DealSheetRow["shares"][number], d: DealSheetRow) => string) => toDecimal(shown.reduce((s, d) => s + mineOf(d).reduce((a, x) => a + fromDecimal(f(x, d)), 0), 0));
  const inTarget = (x: DealSheetRow["shares"][number], d: DealSheetRow) => (d.offTarget ? "0" : x.targetShare);
  const side = (d: DealSheetRow, s: "buyer" | "seller", f: (x: DealSheetRow["shares"][number]) => string) => d.shares.filter((x) => x.side === s).map(f).join(" / ") || "—";
  // [field (none = always shown), head, cell]: a hidden field's column is left out (M-09)
  const cols: [string | null, string, (d: DealSheetRow) => ReactNode][] = [
    [null, "Date", (d) => monthOf(d.firstPaidAt)], [null, "company", (d) => <span key="c"><b>{d.company}</b><span className="sub mono">{d.code}</span></span>],
    ["space", "space", (d) => t("sqm", { space: num(d.space) })], ["type", "type", (d) => d.type], ["location", "location", (d) => d.location], [null, "buyer", (d) => names(d.buyers)],
    [null, "seller", (d) => <span key="s">{sellerNames(d)}{d.sellers.some((s) => !s.approved) && <span className="sub"><Chip tone="warn">{t("sheet.waitingManar")}</Chip></span>}</span>],
    ["source", "source", (d) => serverText(d.source)],
    ["collectedOwner", "owner side", (d) => money(d.collectedOwner)], ["collectedClient", "client side", (d) => money(d.collectedClient)], ["collected", "net commission", (d) => <b key="n">{money(d.collected)}</b>],
    ["shares", "buyer %", (d) => side(d, "buyer", (x) => `${x.schemePercent}%`)], ["shares", "buyer commission", (d) => side(d, "buyer", (x) => short(x.commission))],
    ["shares", "seller %", (d) => side(d, "seller", (x) => `${x.schemePercent}%`)], ["shares", "seller commission", (d) => side(d, "seller", (x) => short(x.commission))],
    [null, "tcr", (d) => <span key="t" className="mono">{d.tcrs.join(" · ") || "—"}</span>],
    ["note", "note", (d) => <span key="no" className="wrap">{d.note}{d.targetBase && <span className="sub">{t("sheet.targetAt", { amount: money(d.targetBase) })}</span>}</span>],
    [null, "deal date", (d) => day(d.closedAt)],
  ];
  // the picked employee's own columns first: their side and %, what they took, what entered their target
  if (person) cols.splice(2, 0,
    ["shares", t("sheet.person.side"), (d) => mineOf(d).map((x) => (x.side === "buyer" ? "Buyer" : "Seller")).join(" / ")],
    ["shares", t("sheet.person.got"), (d) => <b key="g">{mineOf(d).map((x) => money(x.commission)).join(" / ")}</b>],
    ["shares", t("inTarget"), (d) => (d.offTarget ? <Chip key="o" tone="warn">{t("offTarget")}</Chip> : mineOf(d).map((x) => money(x.targetShare)).join(" / "))],
  );
  const shownCols = cols.filter(([k]) => !k || fields.shows(k));
  return (
    <>
      <div className="toolbar">
        <label className="search"><Icon name="search" /><input type="search" placeholder={t("sheet.search")} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t("sheet.searchLabel")} /></label>
        {fields.shows("shares") && (
          <select className="input" style={{ width: "auto" }} value={person} onChange={(e) => setPerson(e.target.value)} aria-label={t("sheet.person.label")}>
            <option value="">{t("sheet.person.all")}</option>
            {people.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        )}
        <span className="hint">{t("sheet.afterApproval")}</span>
      </div>
      {person && fields.shows("shares") && (
        <div className="kpis sm">
          <KpiTile label={t("sheet.person.deals")} value={num(shown.length)} icon="handshake" />
          <KpiTile label={t("sheet.person.gotTotal")} value={money(sum((x) => x.commission))} icon="wallet" tone="ok" />
          <KpiTile label={t("sheet.person.targetTotal")} value={money(sum(inTarget))} icon="chart" tone="warn" />
        </div>
      )}
      <Table head={shownCols.map(([, h]) => h)} empty={t("sheet.empty")} onRow={(i) => onOpen(shown[i]!.id)}
        rows={shown.map((d) => shownCols.map(([, , cell]) => cell(d)))} />
    </>
  );
}

/** M-02 6.1 (voice notes 27/10): every deal, every salesperson — share, what entered the target, commission. */
function Split({ rows, onOpen }: { rows: DealSheetRow[]; onOpen: (id: string) => void }) {
  const t = useTranslations("deals");
  const lines = rows.flatMap((d) => d.shares.map((x) => ({ d, x })));
  return (
    <>
      <Note>{t("split.note")}</Note>
      <Table head={[t("split.deal"), t("sales"), t("split.side"), t("split.share"), t("inTarget"), t("split.percent"), t("split.commission"), t("split.tl")]} empty={t("split.empty")}
        onRow={(i) => onOpen(lines[i]!.d.id)}
        rows={lines.map(({ d, x }) => [
          <span key="d" className="mono">{d.code}<span className="sub">{d.company}</span></span>, x.name,
          <Chip key="s" tone={x.side === "buyer" ? "info" : "acc"}>{x.side === "buyer" ? "Buyer" : "Seller"}</Chip>, money(x.share),
          d.offTarget ? <Chip key="t" tone="warn">{t("offTarget")}</Chip> : money(x.targetShare), `${x.schemePercent}%`, <b key="c">{money(x.commission)}</b>, x.tl ?? "—",
        ])} />
    </>
  );
}

/** Achievements: the month's Leaderboard (M-12 targets); «إنجازاتي» adds the salesperson's own ring on top (no rank: client, 11 Nov). */
function Board({ mine }: { mine: boolean }) {
  const t = useTranslations("deals");
  const q = useAchievements();
  const achieved = useFields("deals").shows("achieved");
  if (!q.data) return q.error ? <Note kind="warn">{q.error.message}</Note> : <Empty text={t("loading")} icon="clock" />;
  const a: Achievements = q.data;
  const meRow = a.rows.find((r) => r.employeeId === a.mine);
  const max = Math.max(1, ...a.rows.map((r) => Number(r.achieved)));
  return (
    <>
      {mine && meRow && (
        <>
          <section className="achv-hero">
            {achieved && <div className="ring" style={{ "--p": Math.min(100, meRow.percent) } as React.CSSProperties}><b className="num">{Math.round(meRow.percent)}%</b><small>{t("achv.ofTarget")}</small></div>}
            <div><h2>{meRow.name}</h2>{achieved && <p>{t("achv.yourTarget", { achieved: money(meRow.achieved), value: money(meRow.value) })}</p>}</div>
          </section>
          <div className="kpis">
            <KpiTile label="Transactions" value={num(meRow.transactions)} sub={t("achv.txSub")} icon="handshake" />
            <KpiTile label={t("achv.visitsDone")} value={num(meRow.visitsDone)} sub="Visit Done" icon="pin" tone="ok" />
            <KpiTile label="Meeting" value={num(meRow.meetings)} sub="Meeting Done" icon="users" />
            <KpiTile label="Inventory" value={num(meRow.inventory)} sub={t("achv.inventorySub")} icon="building" />
            <KpiTile label="Farming" value={num(meRow.farming)} sub={t("achv.activitySub")} icon="route" />
            <KpiTile label="Approach" value={num(meRow.approach)} sub={t("achv.activitySub")} icon="phone" />
          </div>
        </>
      )}
      <Card title="Leaderboard" icon="star" sub={t("achv.boardSub", { label: serverText(a.label) })}>
        <Table head={["#", t("sales"), "Transactions", ...(achieved ? [t("inTarget"), t("achv.target")] : []), t("achv.visits"), "Meeting", "Inventory", "Farming", "Approach"]} empty={t("achv.empty")}
          rows={a.rows.map((r) => [
            <span key="r" className={`rank r${r.rank}`}>{r.rank}</span>, <span key="n" className={r.employeeId === a.mine ? "me-row" : ""}>{r.name}{r.tl && <span className="sub">{r.tl}</span>}</span>,
            num(r.transactions), ...(achieved ? [<div key="v" className="cell-bar"><span className="num">{short(r.achieved)}</span><Bar p={(Number(r.achieved) / max) * 100} /></div>,
            <span key="t">{Math.round(r.percent)}% <span className="sub">{t("achv.of", { value: short(r.value) })}</span></span>] : []), num(r.visitsDone),
            num(r.meetings), num(r.inventory), num(r.farming), num(r.approach),
          ])} />
      </Card>
    </>
  );
}
