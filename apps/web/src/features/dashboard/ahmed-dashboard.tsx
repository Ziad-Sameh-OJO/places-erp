"use client";
import { Fragment, useLayoutEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import type { AhmedDashboard, AhmedTeam, MyDashLayout, AttentionLine, Compared, Funnel, PacedBar, TeamCount, TeamCounts, TlDashboard } from "@places/contracts";
import { DASH_PERIODS, DASH_SIZES, dashCardsOf, fromDecimal, isOpenLead, mergeDashLayout, STRIP_TILES, type DashCard, type DashCardLayout, type DashSize, localDate, quarterOfDay, teamTone, type DashPeriod, stageLabel } from "@places/domain";
import { Card, Chip, DateInput, Empty, Icon, Modal, Table, useAction } from "@/components/ui";
import { api } from "@/lib/api";
import { PeriodPicker, periodParams } from "@/components/period-picker";
import { dateLocale, day, money, moneyIn, num, short } from "@/lib/format";
import { useMe } from "@/lib/me";
import { Gauge } from "./charts";
import { Person, Tile } from "./dashboard-page";
import { useAhmedDashboard, useMyDashLayout, useOfficeDashboard } from "./use-dashboard";
import { AttendanceCard, FieldListCard, TeamTasksCard } from "./office-cards";
import { ApprovalsCard } from "./tl-cards";
import { SeatsDueCard } from "./seats-due-card";
import { MoneyCell, MoneyEye, MoneyShown, useMoneyMask, useMoneyShown } from "./money-mask";
import { useHomePart } from "@/features/home/parts";

/**
 * client 16/12 (Nancy): each card is a part of «home» (catalog packages/domain/src/parts/home.ts); a closed card isn't on
 * the page (the API leaves its data out). The KPI % in the teams / ranking / team tasks come back empty («dashKpis»).
 */
const CARD_PART: Record<DashCard, string> = {
  allLeads: "dashLeads", allDeals: "dashLeads", leads: "dashLeads", visits: "dashLeads", meetings: "dashLeads", nearClose: "dashLeads",
  doneDeals: "dashLeads", approach: "dashLeads", farming: "dashLeads", targets: "dashLeads",
  units: "dashInventory", inventory: "dashInventory", seats: "dashSeats", seatsDue: "dashSeats",
  collected: "dashMoney", received: "dashMoney", expenses: "dashMoney", paid: "dashMoney", money: "dashMoney", income: "dashMoney", advances: "dashMoney",
  collections: "dashCollections", rentFunnel: "dashTeams", saleFunnel: "dashTeams", teams: "dashTeams", ranking: "dashTeams",
  attention: "dashAttention", marketing: "dashMarketing", purchases: "dashPurchases", penalties: "dashPenalties",
  attendance: "dashOffice", teamTasks: "dashOffice", visitsList: "dashOffice", meetingsList: "dashOffice", farmingList: "dashOffice",
  approvals: "dashApprovals",
};

/** The period's API parameters (client 29/11): a month, a quarter or a year picked, or «من / إلى». */
interface Pick { month: string; quarter: string; year: string; from: string; to: string }
function periodQuery(period: DashPeriod, p: Pick): string {
  if (period === "month") return `period=month&month=${p.month}`;
  if (period === "quarter") return `period=quarter&${periodParams(p.quarter)}`;
  if (period === "year") return `period=year&year=${p.year}`;
  if (period === "range") return `period=range&from=${p.from}&to=${p.to}`;
  return `period=${period}`;
}

/**
 * The owners' dashboard on one page (management, 16 Nov; client 29/11: Ahmed Islam's and Safwat's, the same) as a bento
 * grid (design-lab «modern»): the numbers and the target above the fold on a laptop, cards stacked on a phone. Every
 * card follows the period picked unless it says otherwise; every number opens the page or the list behind it.
 */
export function AhmedPage({ kind }: { kind: "ahmed" | "nancy" | "tl" }) {
  const t = useTranslations("dashboard.ahmed");
  const office = kind === "nancy", tl = kind === "tl";
  const [period, setPeriod] = useState<DashPeriod>("today");
  const [pick, setPick] = useState<Pick>(() => {
    const today = localDate(new Date());
    return { month: today.slice(0, 7), quarter: quarterOfDay(today), year: today.slice(0, 4), from: `${today.slice(0, 7)}-01`, to: today };
  });
  const [tq, setTq] = useState(""); // the target card's quarter; "" = the API's default: the period's quarter
  const [person, setPerson] = useState<string | null>(null);
  const router = useRouter();
  const { can } = useMe();
  const part = useHomePart();
  // a person's performance is the reports' (the owners'); on the TL's page a person opens his leads
  const onPerson = tl ? (id: string) => router.push(`/leads?assignedToId=${id}`) : setPerson;
  // client 2/12 «داشبورد التيم ليدر»: the same page with his team only, his attendance and the requests waiting for him
  const q = useAhmedDashboard<AhmedDashboard & Partial<TlDashboard>>(periodQuery(period, pick), tq, tl ? "tl" : "ahmed");
  // client 2/12 «Nancy Dashboard»: the Office Manager's page adds today's attendance, her team's tasks and the field lists
  const o = useOfficeDashboard(periodQuery(period, pick), office).data;
  const lay = useMyDashLayout();
  const strip = useStripTiles(q.data);
  const [shown, setShown] = useMoneyShown();
  const d = q.data, ships = () => mergeDashLayout(null, dashCardsOf(kind));
  const [draft, setDraft] = useState<DashCardLayout[] | null>(null); // null = not arranging
  const qc = useQueryClient(), run = useAction();
  const save = () => run(async () => {
    qc.setQueryData(["dashboard", "my-layout"], await api.put<MyDashLayout>("/dashboard/my-layout", { cards: draft }));
    setDraft(null);
  }, t("edit.saved"));
  // «Team tasks»' people, remembered with her layout
  const pickPeople = (people: string[]) => run(async () => {
    qc.setQueryData(["dashboard", "my-layout"], await api.put<MyDashLayout>("/dashboard/my-layout", { cards: lay.data?.cards ?? ships(), people }));
  });
  const fields = o ?? (d?.visits && d.meetings && d.farming ? { visits: d.visits, meetings: d.meetings, farming: d.farming } : null);
  // the cards the person may see; a section the API sent null is no card at all (and nothing to arrange)
  const cards: Partial<Record<DashCard, ReactNode>> = !d ? {} : {
    ...strip,
    targets: <Targets d={d} onQuarter={setTq} />,
    rentFunnel: <FunnelCard d={d} side="rent" />,
    saleFunnel: <FunnelCard d={d} side="sale" />,
    collections: d.collections && <Collections d={d} />,
    inventory: d.inventory && <InventoryCard d={d} />,
    attention: <Attention d={d} more={o?.attention ?? []} />,
    teams: <Teams teams={d.teams} onPerson={onPerson} flat={tl} />,
    ...(d.attendance ? { attendance: <AttendanceCard a={d.attendance} /> } : {}),
    ...(d.approvals ? { approvals: <ApprovalsCard rows={d.approvals} /> } : {}),
    ranking: <Ranking d={d} onPerson={onPerson} />,
    income: d.income && <Income income={d.income} onPerson={onPerson} />,
    money: (d.money || d.balances) && <MoneyCard d={d} />,
    marketing: !office && d.marketing && <MarketingCard d={d} />,
    ...(o ? {
      attendance: <AttendanceCard a={o.attendance} />,
      teamTasks: <TeamTasksCard team={o.team} picked={lay.data?.people ?? o.people} onPick={pickPeople} />,
    } : {}),
    // Nancy's lists, and (client 2/12) the TL's: his people's only
    ...(fields ? {
      visitsList: <FieldListCard kind="visits" list={fields.visits} multiDay={d.from !== d.to} />,
      meetingsList: <FieldListCard kind="meetings" list={fields.meetings} multiDay={d.from !== d.to} />,
      farmingList: <FieldListCard kind="farming" list={fields.farming} multiDay={d.from !== d.to} />,
    } : {}),
    advances: d.advances && <Advances rows={d.advances} />,
    purchases: d.purchases && <Purchases d={d} />,
    penalties: d.penalties && <Penalties d={d} />,
    // finance, client 2/12: the Seats sheet's dates, for whoever may open that sheet
    seatsDue: can("sheets_accounts") && <SeatsDueCard />,
  };
  const layout = (draft ?? lay.data?.cards ?? ships()).filter((c) => cards[c.id] && part(CARD_PART[c.id]));
  return (
    <MoneyShown value={shown}><div className="dash-a">
      <Header period={period} onPeriod={(p) => { setPeriod(p); setTq(""); }} pick={pick} onPick={(p) => { setPick(p); setTq(""); }} updated={q.dataUpdatedAt} eye={<MoneyEye shown={shown} onChange={setShown} />}
        arrange={!d || lay.isPending ? null : draft
          ? { editing: true, busy: run.busy, onSave: save, onReset: () => setDraft(ships()), onCancel: () => setDraft(null) }
          : { editing: false, onStart: () => setDraft(lay.data?.cards ?? ships()) }} />
      {!d || lay.isPending ? <Empty text={q.isError ? t("bad") : t("loading")} icon="clock" />
        : <Bento layout={layout} all={draft ?? []} cards={cards} editing={!!draft} onChange={setDraft} />}
      {person && <Person id={person} onClose={() => setPerson(null)} />}
    </div></MoneyShown>
  );
}

/** Today's widths on a laptop (12 columns): the page as it shipped, for a card never resized. */
const DEFAULT_SPAN: Partial<Record<DashCard, number>> = {
  targets: 4, rentFunnel: 4, saleFunnel: 4, collections: 5, inventory: 3, attention: 4, teams: 8, ranking: 4, income: 8, money: 4, marketing: 4, advances: 4, purchases: 4, penalties: 4, seatsDue: 4,
  attendance: 12, teamTasks: 12, visitsList: 4, meetingsList: 4, farmingList: 4, approvals: 12,
};
const SPAN: Record<DashSize, number> = { s: 3, m: 4, l: 8, full: 12 };
// a strip tile never resized: the strip's own columns as before (6 / 4 / 3 / 2 a row by the page's width, «b-tile»), S on a laptop
const TILES = new Set<DashCard>(STRIP_TILES);
const spanOf = (c: DashCardLayout) => (c.size ? SPAN[c.size] : DEFAULT_SPAN[c.id] ?? 3);
const cellClass = (c: DashCardLayout) => (!c.size && TILES.has(c.id) ? "b-tile" : `b-${spanOf(c)}`);
/** client 2/12: the cards with money get their own small eye (to show that card's money alone). */
const MONEY_CARDS = new Set<DashCard>(["collected", "received", "expenses", "paid", "targets", "collections", "ranking", "income", "money", "advances", "purchases", "penalties", "seatsDue"]);
const sizeOf = (c: DashCardLayout): DashSize => {
  const n = spanOf(c);
  return n <= 3 ? "s" : n < 8 ? "m" : n < 12 ? "l" : "full";
};

/**
 * The cards in the person's order and sizes (client 2/12 «رتّب الداشبورد», like an iPhone's home screen): while
 * arranging, each card wiggles and shows its handle (drag it onto another card), «قبل / بعد» (keyboards and phones),
 * its size and «خبّيها»; the hidden ones wait in «مخفية» to come back. `layout` = the cards he may see, `all` = every
 * card of the draft (the ones he can't see keep their place in what's saved).
 */
function Bento({ layout, all, cards, editing, onChange }: { layout: DashCardLayout[]; all: DashCardLayout[]; cards: Partial<Record<DashCard, ReactNode>>; editing: boolean; onChange: (l: DashCardLayout[]) => void }) {
  const t = useTranslations("dashboard.ahmed.edit");
  const dragged = useRef<DashCard | null>(null);
  const shown = layout.filter((c) => !c.hidden), hidden = layout.filter((c) => c.hidden);
  const patch = (id: DashCard, p: Partial<DashCardLayout>) => onChange(all.map((c) => (c.id === id ? { ...c, ...p } : c)));
  // takes the target's place: after it when moving down the page, before it when moving up
  const moveTo = (id: DashCard, target: DashCard) => {
    const next = [...all], from = next.findIndex((c) => c.id === id), to = next.findIndex((c) => c.id === target);
    next.splice(to, 0, ...next.splice(from, 1));
    onChange(next);
  };
  return <>
    {editing && hidden.length > 0 && (
      <div className="dash-tray" role="group" aria-label={t("hidden")}>
        <small className="hint">{t("hidden")}</small>
        {hidden.map((c) => <button key={c.id} type="button" className="btn ghost sm" onClick={() => patch(c.id, { hidden: false })} title={t("show")}><Icon name="eye" />{t(`cards.${c.id}`)}</button>)}
      </div>
    )}
    <div className="bento">
      {shown.map((c, i) => (
        <div key={c.id} className={`dash-cell ${cellClass(c)}${editing ? " arranging" : ""}`} draggable={editing}
          {...(editing ? {
            onDragStart: (e: DragEvent) => { dragged.current = c.id; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", c.id); },
            onDragOver: (e: DragEvent) => e.preventDefault(),
            onDrop: (e: DragEvent) => { e.preventDefault(); if (dragged.current && dragged.current !== c.id) moveTo(dragged.current, c.id); dragged.current = null; },
          } : {})}>
          {editing && (
            <div className="dash-tools" role="group" aria-label={t(`cards.${c.id}`)}>
              <span className="grip" title={t("drag")} aria-hidden><Icon name="grip" /></span>
              <b>{t(`cards.${c.id}`)}</b>
              <button type="button" className="btn ghost sm" disabled={i === 0} onClick={() => moveTo(c.id, shown[i - 1]!.id)}>{t("before")}</button>
              <button type="button" className="btn ghost sm" disabled={i === shown.length - 1} onClick={() => moveTo(c.id, shown[i + 1]!.id)}>{t("after")}</button>
              <span className="seg" role="group" aria-label={t("size")}>
                {DASH_SIZES.map((s) => <button key={s} type="button" aria-pressed={sizeOf(c) === s} title={t(`sizeNames.${s}`)} onClick={() => patch(c.id, { size: s })}>{t(`sizes.${s}`)}</button>)}
              </span>
              <button type="button" className="btn ghost sm" onClick={() => patch(c.id, { hidden: true })} title={t("hide")} aria-label={t("hide")}><Icon name="eye" /></button>
            </div>
          )}
          {MONEY_CARDS.has(c.id) ? <MoneyCell>{cards[c.id]}</MoneyCell> : cards[c.id]}
        </div>
      ))}
    </div>
  </>;
}

/** The header's «رتّب الداشبورد», or while arranging «تمام» / «رجّع الترتيب الأصلي» / «إلغاء»; null while the page loads. */
type Arrange = null | { editing: false; onStart: () => void } | { editing: true; busy: boolean; onSave: () => void; onReset: () => void; onCancel: () => void };

function Header({ period, onPeriod, pick, onPick, updated, eye, arrange }: { period: DashPeriod; onPeriod: (p: DashPeriod) => void; pick: Pick; onPick: (p: Pick) => void; updated: number; eye: ReactNode; arrange: Arrange }) {
  const t = useTranslations("dashboard.ahmed");
  const { me } = useMe();
  const time = (ms: number) => new Date(ms).toLocaleTimeString(dateLocale(), { timeZone: "Africa/Cairo", hour: "numeric", minute: "2-digit" });
  const thisYear = Number(localDate(new Date()).slice(0, 4)), years = Array.from({ length: thisYear - 2024 }, (_, i) => String(thisYear - i)); // from 2025, when the figures start
  const set = (k: keyof Pick) => (v: string) => v && onPick({ ...pick, [k]: v });
  return (
    <div className="dash-head">
      <h2>{t("hello", { name: me?.name.split(" ")[0] ?? "" })}</h2>
      <div className="seg" role="group" aria-label={t("period")}>
        {DASH_PERIODS.map((p) => <button key={p} aria-pressed={period === p} onClick={() => onPeriod(p)}>{t(`periods.${p}`)}</button>)}
      </div>
      {period === "month" && <label className="date-f"><span>{t("pick.month")}</span><input type="month" value={pick.month} onChange={(e) => set("month")(e.target.value)} /></label>}
      {period === "quarter" && <PeriodPicker value={pick.quarter} onChange={set("quarter")} />}
      {period === "year" && (
        <label className="date-f"><span>{t("pick.year")}</span>
          <select value={pick.year} onChange={(e) => set("year")(e.target.value)}>{years.map((y) => <option key={y} value={y}>{y}</option>)}</select>
        </label>
      )}
      {period === "range" && <>
        <label className="date-f"><span>{t("pick.from")}</span><DateInput value={pick.from} max={pick.to} onChange={(e) => set("from")(e.target.value)} aria-label={t("pick.from")} /></label>
        <label className="date-f"><span>{t("pick.to")}</span><DateInput value={pick.to} min={pick.from} onChange={(e) => set("to")(e.target.value)} aria-label={t("pick.to")} /></label>
      </>}
      <span className="spacer" />
      {updated > 0 && <small className="hint">{t("updated", { time: time(updated) })}</small>}
      {eye}
      {arrange && !arrange.editing && <button type="button" className="btn ghost sm" onClick={arrange.onStart}><Icon name="board" />{t("edit.start")}</button>}
      {arrange?.editing && <>
        <button type="button" className="btn ghost sm" onClick={arrange.onReset}><Icon name="undo" />{t("edit.reset")}</button>
        <button type="button" className="btn ghost sm" onClick={arrange.onCancel}>{t("edit.cancel")}</button>
        <button type="button" className="btn sm" onClick={arrange.onSave} disabled={arrange.busy}>{t("edit.save")}</button>
      </>}
    </div>
  );
}

/** ▲ / ▼ in %; nothing when there was nothing before to compare with. */
const delta = (c: Compared<number>) => (c.before > 0 ? ((c.now - c.before) / c.before) * 100 : null);
const moneyDelta = (c: Compared<string>) => delta({ now: fromDecimal(c.now), before: fromDecimal(c.before) });
const NEAR = encodeURIComponent("Near to Close");

/**
 * The numbers strip's tiles (client 2/12 «كل رقم لوحده»: each a card of its own to move, resize or hide), in today's
 * order; a tile the page has nothing for (the company's totals and the money on the TL's page) isn't there.
 */
function useStripTiles(d: AhmedDashboard | undefined): Partial<Record<DashCard, ReactNode>> {
  const t = useTranslations("dashboard.ahmed.strip");
  if (!d) return {};
  const s = d.strip, co = s.company, days = `from=${d.from}&to=${d.to}`;
  const split = (x: { rent: number; sale: number }) => t("split", { rent: num(x.rent), sale: num(x.sale) });
  const box = (tile: ReactNode) => <div className="dash-strip">{tile}</div>;
  const tile = (key: "visits" | "meetings" | "doneDeals" | "leads" | "units" | "approach" | "farming", c: Compared, icon: Parameters<typeof Tile>[0]["icon"], href: string | null, note?: string) =>
    box(<Tile label={t(key)} value={num(c.now)} sub={t("before", { n: num(c.before) })} {...(note ? { note } : {})} delta={delta(c)} icon={icon} {...(href ? { href } : {})} />);
  const m2 = (n: number) => t("m2", { n: num(n) });
  return {
    // client 2/12: the company's totals now, whatever the period (not on the TL's page)
    allLeads: co && box(<Tile label={t("allLeads")} value={num(co.leads.total)} sub={split(co.leads)} note={t("tillToday")} icon="layers" href="/leads" />),
    allDeals: co && box(<Tile label={t("allDeals")} value={num(co.deals.total)} sub={split(co.deals)} note={t("tillToday")} icon="handshake" href="/deals" />),
    // client 2/12: the Seats' m² now, Available and Rented under it; only for who may open the Seats grid
    seats: co?.seats && box(<Tile label="Seats" value={m2(co.seats.total)} sub={t("seatsSplit", { available: num(co.seats.available), rented: num(co.seats.rented) })} note={t("now")} icon="board" href="/sheets" />),
    // client 2/12, in this order; every number opens its own list, filtered to the same days (management, 22 Nov)
    leads: tile("leads", s.leads, "users", `/leads?${days}`),
    visits: tile("visits", s.visits, "pin", `/leads?visit=visit&visitFrom=${d.from}&visitTo=${d.to}`),
    meetings: tile("meetings", s.meetings, "users", `/leads?visit=meeting&visitFrom=${d.from}&visitTo=${d.to}`),
    // client 29/11: Near to Close now, and today's money in and out whatever the period
    nearClose: box(<Tile label={t("nearClose")} value={num(s.nearClose)} sub={t("now")} icon="star" href={`/leads?stage=${NEAR}`} />),
    doneDeals: tile("doneDeals", s.doneDeals, "handshake", `/deals?${days}`, split(s.doneDeals)),
    // client 2/12: the field work done in the period and what it opened (Approach: no activities list to open)
    approach: s.approach && tile("approach", s.approach, "phone", null, t("requests", { n: num(s.approach.requests) })),
    farming: s.farming && tile("farming", s.farming, "route", `/inventory?addedFrom=${d.from}&addedTo=${d.to}`, t("gotUnits", { n: num(s.farming.units) })),
    units: tile("units", s.units, "building", `/inventory?addedFrom=${d.from}&addedTo=${d.to}`, split(s.units)),
    collected: s.collected && box(<Cash label={t("collected")} now={s.collected.now} before={s.collected.before} icon="bank" />),
    received: s.today && box(<Cash label={t("received")} now={s.today.received} sub={t("today")} icon="bank" tone="ok" />),
    expenses: s.expenses && box(<Cash label={t("expenses")} now={s.expenses.now} before={s.expenses.before} icon="wallet" />),
    paid: s.today && box(<Cash label={t("paid")} now={s.today.paid} sub={t("today")} icon="wallet" tone="warn" />),
  };
}

/** A money tile: the amount (and the previous one) masked until the eye shows it (client 2/12); the ▲ / ▼ % stays. */
function Cash({ label, now, before, sub, icon, tone }: { label: string; now: string; before?: string; sub?: string; icon: "bank" | "wallet"; tone?: "ok" | "warn" }) {
  const t = useTranslations("dashboard.ahmed.strip"), hide = useMoneyMask();
  const line = before == null ? sub : t("before", { n: hide(money(before)) });
  return <Tile label={label} value={hide(money(now))} {...(line ? { sub: line } : {})} delta={before == null ? null : moneyDelta({ now, before })} icon={icon} {...(tone ? { tone } : {})} href="/finance?tab=cash" />;
}

/** client 29/11: Rent's leads or Sale's (Resale, Primary, Income) that came in the period, by their stage now, with their total. */
function FunnelCard({ d, side }: { d: AhmedDashboard; side: "rent" | "sale" }) {
  const t = useTranslations("dashboard.ahmed.funnel");
  const f: Funnel = d.funnels[side], max = Math.max(1, ...f.steps.map((s) => s.count));
  // the leads list takes one type: Rent's rows open Rent; Sale's open the stage (every type)
  const leads = (more: string) => `/leads?from=${d.from}&to=${d.to}${side === "rent" ? "&type=Rent" : ""}${more}`;
  return (
    <Card title={t(side)} icon="layers"
      extra={<Link href={leads("")} className="total-a" title={t("totalHint")}>{t("total")} <b className="num">{num(f.total)}</b></Link>}>
      <div className="hbars">
        {f.steps.map((s) => (
          <Link key={s.stage} href={isOpenLead(s.stage) ? leads(`&stage=${encodeURIComponent(s.stage)}`) : `/deals?from=${d.from}&to=${d.to}`} className="hb">
            <span className="hb-l">{stageLabel(s.stage)}</span><div className="bar"><i style={{ width: `${(s.count / max) * 100}%` }} /></div>
            <span className="hb-v">{num(s.count)}</span>
            <small className="hint conv">{s.next == null ? "" : t("next", { pct: s.next })}</small>
          </Link>
        ))}
      </div>
    </Card>
  );
}

/**
 * What the company must make, in money (management, 22 Nov; client 29/11): the year's target and one quarter's, each a
 * half ring with the pace tick and «محتاجين X في اليوم»; the quarter is picked on the card and the year follows it.
 */
function Targets({ d, onQuarter }: { d: AhmedDashboard; onQuarter: (q: string) => void }) {
  const t = useTranslations("dashboard.ahmed.targets");
  const href = `/reports?quarter=${d.targetQuarter}`, setHref = `/reports?tab=plan&year=${d.year}&q=${d.targetQuarter.slice(-1)}`;
  return (
    <Card title={t("title")} icon="trend" className="target-a" extra={<PeriodPicker value={d.targetQuarter} onChange={(v) => v && onQuarter(v)} bare />}>
      <div className="gauges-a">
        {/* client 2/12: the TL's page has his team's quarter only */}
        {d.targets.year && <Meter label={t("year", { year: d.year })} bar={d.targets.year} href={href} />}
        <Meter label={t("quarter", { quarter: d.targetQuarter.replace(/^(\d{4})-(Q\d)$/, "$2 $1") })} bar={d.targets.quarter} href={href} />
      </div>
      {/* one button for both: they open the same page (the owners' only: a TL doesn't set targets) */}
      {d.targets.year && (!hasGoal(d.targets.year) || !hasGoal(d.targets.quarter)) && <Link className="btn ghost sm" href={setHref}><Icon name="plus" />{t("set")}</Link>}
    </Card>
  );
}

/** `href`: the targets of the card's quarter on «التقارير والتارجت», where each salesperson's month targets are set. */
const hasGoal = (bar: PacedBar) => bar.goal !== "" && fromDecimal(bar.goal) > 0;

function Meter({ label, bar, href }: { label: string; bar: PacedBar; href: string }) {
  const hide = useMoneyMask();
  const t = useTranslations("dashboard.ahmed.targets");
  const goal = bar.goal === "" ? 0 : fromDecimal(bar.goal);
  if (!goal) return (
    <div className="meter-a empty">
      <svg viewBox="0 0 130 74" aria-hidden="true"><path d="M13 66 A52 52 0 0 1 117 66" /></svg>
      <small>{label}</small>
      <p>{t("none")}</p>
    </div>
  );
  const mark = bar.expected ? Math.round((fromDecimal(bar.expected) / goal) * 100) : null;
  return (
    <Link href={href} className="meter-a">
      <div className="gauge-w">
        <Gauge bar={bar} markTitle={t("mark")} label={t("aria", { label, pct: bar.percent ?? 0, mark: mark ?? 0 })} />
        <div className="gauge-t"><strong className="num">{bar.percent == null ? "—" : `${bar.percent}%`}</strong></div>
      </div>
      <small>{label}</small>
      {bar.achieved !== "" && <b className="num" title={t("of", { achieved: hide(money(bar.achieved)), goal: hide(money(bar.goal)) })}>{t("of", { achieved: hide(short(bar.achieved)), goal: hide(short(bar.goal)) })}</b>}
      {mark != null && <small className="hint"><i className="tick" />{t("should", { amount: hide(short(bar.expected)) })}</small>}
      {bar.perDay && <small className="per">{t("perDay", { amount: hide(short(bar.perDay)) })}</small>}
    </Link>
  );
}

const STATE_TONE = { late: "bad", partial: "warn", due: "info" } as const;

/** client 29/11 «التحصيل»: one table — client · amount expected · due from · state, overdue first; a row opens the contract. */
function Collections({ d }: { d: AhmedDashboard }) {
  const hide = useMoneyMask();
  const t = useTranslations("dashboard.ahmed.collections");
  const router = useRouter();
  const rows = d.collections ?? [];
  return (
    <Card title={t("title")} sub={t("sub")} icon="wallet">
      <div className="tbl-wrap">
        <Table head={[t("client"), t("amount"), t("from"), t("state")]} empty={t("none")} onRow={(i) => router.push(`/contracts?open=${rows[i]!.contractId}`)}
          rows={rows.map((r) => [
            <span key="c">{r.client}<small className="hint"> · {r.code}</small></span>, <b key="a" className="num">{hide(moneyIn(r.amount, r.currency))}</b>,
            <span key="f" className="num">{day(r.dueOn)}</span>, <Chip key="s" tone={STATE_TONE[r.state]}>{t(`states.${r.state}`)}</Chip>,
          ])} />
      </div>
    </Card>
  );
}

const pctText = (p: number | null) => (p == null ? "—" : `${p}%`);

/** The teams by their percent of the quarter's money target; a row opens its people in place, a person opens his performance. */
function Teams({ teams, onPerson, flat = false }: { teams: AhmedTeam[]; onPerson: (id: string) => void; flat?: boolean }) {
  const t = useTranslations("dashboard.ahmed.teams");
  const [picked, setOpen] = useState<string | null>(null);
  // client 2/12: the TL's page is his one team, a row per person, always open
  const open = flat ? teams[0]?.tlId ?? null : picked;
  // client 2/12: these columns in this order, for a team and for each of its people
  const cols: TeamCount[] = ["deals", "visits", "meetings", "inventory", "farming", "leads", "requests", "calls", "late"];
  const counts = (x: TeamCounts) => cols.map((k) => <td key={k} className="num">{x[k] == null ? "—" : num(x[k])}</td>);
  const wrap = useTenRows<HTMLDivElement>("tbody tr", [teams, open]);
  return (
    <Card title={t("title")} icon="users">
      {!teams.length ? <p className="hint">{t("none")}</p> : <div className="tbl-wrap ten" ref={wrap}><table className="dash-teams">
        <thead><tr>
          <th>{t("team")}</th><th title={t("percent")}>{t("short.percent")}</th><th title={t("kpiHint")}>{t("kpi")}</th>
          {cols.map((k) => <th key={k} title={t(`hint.${k}`)}>{t(`short.${k}`)}</th>)}
        </tr></thead>
        <tbody>{teams.map((x) => (
          <Fragment key={x.tlId}>
            <tr className="click" onClick={() => setOpen(open === x.tlId ? null : x.tlId)} aria-expanded={open === x.tlId} tabIndex={0}
              onKeyDown={(e) => { if (e.key === "Enter") setOpen(open === x.tlId ? null : x.tlId); }}>
              <td><span aria-hidden className="hint">{open === x.tlId ? "▾" : "◂"}</span> {x.team ?? x.tl}<small className="hint"> · {x.tl}</small></td>
              <td><Chip tone={teamTone(x.percent)}>{pctText(x.percent)}</Chip></td><td className="num">{pctText(x.kpi)}</td>
              {counts(x)}
            </tr>
            {open === x.tlId && x.members.map((p) => (
              <tr key={p.employeeId} className="click sub" onClick={() => onPerson(p.employeeId)} tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") onPerson(p.employeeId); }}>
                <td>{p.name}</td><td><Chip tone={teamTone(p.percent)}>{pctText(p.percent)}</Chip></td><td className="num">{pctText(p.kpi)}</td>
                {counts(p)}
              </tr>
            ))}
          </Fragment>
        ))}</tbody>
      </table></div>}
    </Card>
  );
}

/** client 29/11: every salesperson by the money he brought in this quarter (never the period picked), against his money target. */
function Ranking({ d, onPerson }: { d: AhmedDashboard; onPerson: (id: string) => void }) {
  const hide = useMoneyMask();
  const t = useTranslations("dashboard.ahmed.ranking");
  const wrap = useTenRows<HTMLDivElement>(".acct", d.ranking.rows);
  return (
    <Card title={t("title")} sub={t("sub", { quarter: d.ranking.quarter.replace(/^(\d{4})-(Q\d)$/, "$2 $1") })} icon="star">
      <div className="tbl-wrap ten" ref={wrap}>
        {!d.ranking.rows.length ? <p className="hint">{t("none")}</p> : d.ranking.rows.map((r, i) => (
          <div key={r.employeeId} className="acct click" role="button" tabIndex={0} onClick={() => onPerson(r.employeeId)} onKeyDown={(e) => { if (e.key === "Enter") onPerson(r.employeeId); }}>
            <span className="hint num">{i + 1}</span>
            <span className="spacer">{r.name}{r.goal !== "" && <small>{t("of", { goal: hide(short(r.goal)) })}</small>}</span>
            <b className="num">{r.achieved === "" ? "" : hide(short(r.achieved))}</b><Chip tone={teamTone(r.percent)}>{pctText(r.percent)}</Chip>
          </div>
        ))}
      </div>
    </Card>
  );
}

/**
 * client 2/12 «دخل السيلز»: the ranking's people — «هولد» (commission owed to him now) first, then what he was paid in the
 * period: «اخد إجمالي» = «عمولات» + «مرتبات» + «مكافآت». A row opens his performance.
 */
function Income({ income, onPerson }: { income: NonNullable<AhmedDashboard["income"]>; onPerson: (id: string) => void }) {
  const hide = useMoneyMask();
  const t = useTranslations("dashboard.ahmed.income");
  const wrap = useTenRows<HTMLDivElement>("tbody tr", income.rows);
  const cols = ["hold", "total", "commissions", "salaries", "rewards"] as const;
  const hints: Partial<Record<(typeof cols)[number], string>> = { hold: t("holdHint"), total: t("totalHint"), rewards: t("rewardsHint") };
  return (
    <Card title={t("title")} sub={t("sub")} icon="wallet">
      {!income.rows.length ? <p className="hint">{t("none")}</p> : <div className="tbl-wrap ten" ref={wrap}><table className="dash-teams">
        <thead><tr><th>{t("name")}</th>{cols.map((k) => <th key={k} title={hints[k]}>{t(k)}</th>)}</tr></thead>
        <tbody>{income.rows.map((r) => (
          <tr key={r.employeeId} className="click" onClick={() => onPerson(r.employeeId)} tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") onPerson(r.employeeId); }}>
            <td>{r.name}</td>{cols.map((k) => <td key={k} className="num" title={hide(money(r[k]))}>{hide(short(r[k]))}</td>)}
          </tr>
        ))}</tbody>
        <tfoot><tr><td>{t("sum")}</td>{cols.map((k) => <td key={k} className="num" title={hide(money(income.total[k]))}>{hide(short(income.total[k]))}</td>)}</tr></tfoot>
      </table></div>}
    </Card>
  );
}

/**
 * client 2/12: a long table shows its first 10 rows and scrolls the rest inside the card (its header and totals row
 * stay put, CSS sticky): the wrapper's height is measured to the 10th row's bottom, again whenever the card resizes.
 */
function useTenRows<T extends HTMLElement>(rows: string, data: unknown) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const tenth = el.querySelectorAll<HTMLElement>(rows)[9], more = el.querySelectorAll(rows).length > 10;
      const foot = el.querySelector("tfoot")?.getBoundingClientRect().height ?? 0;
      el.style.maxHeight = more && tenth ? `${Math.ceil(tenth.getBoundingClientRect().bottom - el.getBoundingClientRect().top + el.scrollTop + foot)}px` : "";
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [rows, data]);
  return ref;
}

/** «محتاج انتباهك» (client 29/11): a count each, opening its page or its list. */
function Attention({ d, more }: { d: AhmedDashboard; more: AttentionLine[] }) {
  const t = useTranslations("dashboard.ahmed.attention");
  const [open, setOpen] = useState<AttentionLine | null>(null);
  const label = (a: AttentionLine) => t(a.key, { days: d.staleDays });
  return (
    <Card title={t("title")} icon="alert">
      {/* client 2/12 (Nancy): anyone's late tasks and the tickets past their SLA come first */}
      {[...more, ...d.attention].map((a) => {
        const body = <><Chip tone={a.count ? "bad" : "ok"}>{num(a.count)}</Chip><span className="spacer">{label(a)}</span></>;
        return a.href ? <Link key={a.key} href={a.href} className="acct">{body}</Link>
          : <button key={a.key} type="button" className="acct" onClick={() => setOpen(a)} disabled={!a.count}>{body}</button>;
      })}
      {open && <AttentionList line={open} title={label(open)} onClose={() => setOpen(null)} />}
    </Card>
  );
}

function AttentionList({ line, title, onClose }: { line: AttentionLine; title: string; onClose: () => void }) {
  const t = useTranslations("dashboard.ahmed.attention");
  const items = line.items ?? [];
  return (
    <Modal title={`${title} (${num(line.count)})`} onClose={onClose}>
      <div className="attn-list">
        {items.map((x, i) => (
          <Link key={`${x.href}-${i}`} href={x.href} className="acct">
            <span className="spacer">{x.text}<small>{x.sub}</small></span>
            {x.move && <small className="hint">{t("moved", { from: x.move.from, to: x.move.to })}</small>}
            {x.block && <small className="hint">{t("block", { n: x.block.leads, by: x.block.by })}</small>}
            {x.minutes != null && <Chip tone="warn">{t("lateBy", { minutes: x.minutes })}</Chip>}
          </Link>
        ))}
        {line.count > items.length && <p className="hint">{t("more", { n: num(line.count - items.length) })}</p>}
      </div>
    </Modal>
  );
}

/** «الفلوس»: the period's collections, what clients owe, the next 7 days' installments, and the balances now (client 29/11). */
function MoneyCard({ d }: { d: AhmedDashboard }) {
  const hide = useMoneyMask();
  const t = useTranslations("dashboard.ahmed.money");
  const m = d.money, b = d.balances;
  // client 2/12: the balances now first, then what clients owe and the next 7 days' installments (the period's collected money is on the strip)
  return (
    <Card title={t("title")} icon="wallet">
      {b && <>
        <small className="hint">{t("now")}</small>
        <Link href="/finance?tab=cash" className="acct"><span className="spacer">{t("company")}</span><b>{hide(money(b.company))}</b></Link>
        <Link href="/finance?tab=cash" className="acct"><span className="spacer">{t("usd")}{b.usd == null && <small>{t("noUsd")}</small>}</span><b>{b.usd == null ? "—" : hide(moneyIn(b.usd, "USD"))}</b></Link>
        <Link href="/finance?tab=cash" className="acct"><span className="spacer">{t("charity")}</span><b>{hide(money(b.charity))}</b></Link>
        {b.custody.map((c) => <Link key={c.name} href="/finance?tab=custody" className="acct"><span className="spacer">{t("custody", { name: c.name.split(" ")[0] ?? c.name })}</span><b>{hide(money(c.balance))}</b></Link>)}
      </>}
      {m?.receivables != null && <Link href="/finance?tab=bs" className="acct"><span className="spacer">{t("receivables")}</span><b>{hide(money(m.receivables))}</b></Link>}
      {/* client 29/11: the dollar installments beside the pounds, never added to them */}
      {m && <Link href="/contracts" className="acct"><span className="spacer">{t("nextWeek", { count: m.nextWeek.count })}</span><b>{hide(money(m.nextWeek.amount))}{m.usd && fromDecimal(m.usd.nextWeek) > 0 ? ` + ${hide(moneyIn(m.usd.nextWeek, "USD"))}` : ""}</b></Link>}
    </Card>
  );
}

/** client 29/11: the period's units added, rented and sold — three numbers, never added together. */
function InventoryCard({ d }: { d: AhmedDashboard }) {
  const t = useTranslations("dashboard.ahmed.inventory");
  const inv = d.inventory!;
  // client 2/12: Rent's and Sale's new units by area group, the total, then what closed; the list takes one type, so Sale opens every type
  const table = (side: "rent" | "sale") => {
    const tab = side === "rent" ? "type=Rent&" : "", added = `/inventory?${tab}addedFrom=${d.from}&addedTo=${d.to}`, x = inv.byArea[side];
    return (
      <div className="inv-t" role="group" aria-label={t(side)}>
        <small className="hint">{t(side)}</small>
        {x.rows.map((r) => <Link key={r.group} href={added} className="acct"><span className="spacer">{t(`groups.${r.group}`)}</span><b className="num">{num(r.count)}</b></Link>)}
        <Link href={added} className="acct total"><span className="spacer">{t("added")}</span><b className="num">{num(x.total)}</b></Link>
        <Link href={`/inventory${side === "rent" ? "?type=Rent" : ""}`} className="acct"><span className="spacer">{t(side === "rent" ? "rented" : "sold")}</span><b className="num">{num(side === "rent" ? inv.rented : inv.sold)}</b></Link>
      </div>
    );
  };
  return (
    <Card title={t("title")} icon="building">
      <div className="inv-ts">{table("rent")}{table("sale")}</div>
    </Card>
  );
}

/** «Marketing» (client 29/11, by the period): the channels by the leads they brought, the ads marketing typed, the campaigns. */
function MarketingCard({ d }: { d: AhmedDashboard }) {
  const t = useTranslations("dashboard.ahmed.marketing");
  const m = d.marketing!;
  return (
    <Card title={t("title")} icon="megaphone">
      <small className="hint">{t("channels")}</small>
      {m.channels.length ? m.channels.map((c) => (
        <Link key={c.channel} href={`/leads?channel=${encodeURIComponent(c.channel)}&from=${d.from}&to=${d.to}`} className="acct"><span className="spacer">{c.channel}</span><b className="num">{num(c.leads)}</b></Link>
      )) : <small className="hint">{t("noLeads")}</small>}
      <small className="hint">{t("ads")}</small>
      <Link href="/marketing" className="row">
        {m.ads.length ? m.ads.map((a) => <Chip key={a.channel}>{a.channel} {num(a.count)}</Chip>) : <small className="hint">{t("noAds")}</small>}
      </Link>
      <Link href="/marketing?tab=camps" className="row">
        {m.live.map((c) => <Chip key={c.id} tone="ok">{c.name}</Chip>)}
        {m.off.map((c) => <Chip key={c.id} tone="bad">{c.name}</Chip>)}
        {!m.live.length && !m.off.length && <small className="hint">{t("noCampaigns")}</small>}
      </Link>
    </Card>
  );
}

/** client 29/11 «السلف»: every employee with an open advance, and how much (as of now). */
function Advances({ rows }: { rows: { name: string; balance: string }[] }) {
  const hide = useMoneyMask();
  const t = useTranslations("dashboard.ahmed.advances");
  return (
    <Card title={t("title")} sub={t("sub")} icon="users">
      {rows.length ? rows.map((r) => <Link key={r.name} href="/finance?tab=cash" className="acct"><span className="spacer">{r.name}</span><b>{hide(money(r.balance))}</b></Link>)
        : <p className="hint">{t("none")}</p>}
    </Card>
  );
}

/** client 2/12 «المشتريات»: every purchase procurement made in the period (by the day it was settled), the total first. */
function Purchases({ d }: { d: AhmedDashboard }) {
  const hide = useMoneyMask();
  const t = useTranslations("dashboard.ahmed.purchases"), ts = useTranslations("procurement.status");
  const p = d.purchases!;
  return (
    <Card title={t("title")} sub={t("sub", { n: num(p.count) })} icon="cart">
      <Link href="/procurement" className="acct total"><span className="spacer">{t("total")}</span><b>{p.total ? hide(money(p.total)) : "—"}</b></Link>
      {p.items.length ? (
        <div className="attn-list dash-scroll">
          {p.items.map((x) => (
            <Link key={x.id} href={`/procurement?open=${x.id}`} className="acct">
              <span className="spacer">{x.item}<small>{t("by", { no: x.no, name: x.createdBy.name, day: day(x.settledAt ?? x.createdAt) })}</small></span>
              <Chip tone={x.status === "Posted" ? "ok" : "warn"}>{ts(x.status)}</Chip>
              <b>{x.amount ? hide(money(x.amount)) : "—"}</b>
            </Link>
          ))}
          {p.count > p.items.length && <p className="hint">{t("more", { n: num(p.count - p.items.length) })}</p>}
        </div>
      ) : <p className="hint">{t("none")}</p>}
    </Card>
  );
}

/** client 2/12 «الجزاءات»: every penalty given in the period (approved or waiting for HR): who, the deduction, why. */
function Penalties({ d }: { d: AhmedDashboard }) {
  const hide = useMoneyMask();
  const t = useTranslations("dashboard.ahmed.penalties");
  const p = d.penalties!;
  return (
    <Card title={t("title")} sub={t("sub", { n: num(p.items.length) })} icon="alert">
      <Link href="/hr?tab=care" className="acct total"><span className="spacer">{t("total")}</span><b>{p.total ? hide(money(p.total)) : "—"}</b></Link>
      {p.items.length ? (
        <div className="attn-list dash-scroll">
          {p.items.map((x) => (
            <Link key={x.id} href="/hr?tab=care" className="acct">
              <span className="spacer">{x.name}<small>{[x.type, x.text].filter(Boolean).join(" · ")}</small><small>{day(x.day)}</small></span>
              {x.status === "pending" && <Chip tone="warn">{t("pending")}</Chip>}
              <b>{t("days", { n: x.deductionDays })}{x.deductionAmount ? <small>{hide(money(x.deductionAmount))}</small> : null}</b>
            </Link>
          ))}
        </div>
      ) : <p className="hint">{t("none")}</p>}
    </Card>
  );
}
