"use client";
import { SavedFilters } from "@/components/saved-filters";
import { useNewParam } from "@/lib/new-param";
import { useEffect, useState } from "react";
import type { TicketView } from "@places/contracts";
import { Fab, KpiTile } from "@/components/blocks";
import { Avatar, Card, Empty, Field, Icon, Modal, Note, Tabs, onFormSubmit, useAction } from "@/components/ui";
import { api } from "@/lib/api";
import { ago, num, listSep } from "@/lib/format";
import { useMe } from "@/lib/me";
import { TicketChips } from "./ticket-bits";
import { useTranslations } from "next-intl";
import { serverText } from "@/lib/server-text";
import { TicketDrawer } from "./ticket-drawer";
import { PeoplePicker } from "./people-picker";
import { LeaveAskModal } from "@/features/hr/leaves";
import { useRefreshTickets, useSlaReport, useTicketOptions, useTicketSummary, useTickets } from "./use-tickets";

const PAGE = 50;
/** Client 16/12 (Nancy): each tab of the page is a part of its own (PARTS.tickets); the API checks the same key per view. */
const TAB_PART: Record<TicketView, string> = { mine: "tabMine", forMe: "tabForMe", assigned: "tabDept", late: "tabLate", open: "tabAll", closed: "tabClosed", all: "tabAll" };

/**
 * M-06 · التذاكر (demo tickets.js): the four tiles, the tabs, the ticket list (late first in colour), the SLA note,
 * the response rate per department, a new ticket, and a ticket's drawer. Who sees which ticket is the API's.
 */
export function TicketsPage() {
  const t = useTranslations("tickets.page");
  const { me, can, part } = useMe();
  const [view, setView] = useState<TicketView>("mine");
  const [q, setQ] = useState("");
  const [assignee, setAssignee] = useState("");
  const [department, setDepartment] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  // client 16/12 (Nancy): «تذكرة جديدة» and the number tiles are parts of their own too
  const canNew = can("tickets", "create") && part("tickets", "btnNew");
  const tiles = part("tickets", "secTiles");
  useNewParam("1", () => setCreating(true), canNew); // «جديد ← تذكرة لقسم تاني» (0.16)
  const [selfReq, setSelfReq] = useState<"leave" | "outside" | null>(null); // 8.5: the same forms as «حسابي» (demo tickets.js selfReq)
  const tl = useTranslations("hr");
  const s = useTicketSummary(tiles).data;
  const options = useTicketOptions().data;
  // a notification links to /tickets?id=…
  useEffect(() => { const id = new URLSearchParams(window.location.search).get("id"); if (id) setOpen(id); }, []);
  // the department comes from the tiles, or from «حسابي» when the tiles are closed for him (the same employee record)
  const myDept = s?.department ?? me?.profile.department ?? null;
  const dept = myDept && options?.departments.includes(myDept) ? myDept : null;
  const allTabs: [TicketView, string, number?][] = [["mine", t("tabs.mine")], ["forMe", t("tabs.forMe")], ...(dept ? [["assigned", t("tabs.assigned", { department: serverText(dept) })] as [TicketView, string]] : []), ["late", t("tabs.late")], ["open", t("tabs.open")], ["closed", t("tabs.closed")], ["all", t("tabs.all")]];
  // a closed tab isn't offered; the one picked (or saved in «فلاتري») falls back to the first open tab
  const tabs = allTabs.filter(([v]) => part("tickets", TAB_PART[v]));
  const order: TicketView[] = ["mine", "forMe", "assigned", "late", "open", "closed", "all"];
  const shown: TicketView | null = part("tickets", TAB_PART[view]) ? view : order.find((v) => part("tickets", TAB_PART[v]) && (v !== "assigned" || !!dept)) ?? null;
  const list = useTickets(shown ?? "mine", q, page, PAGE, { assignee, department }, !!shown);
  const items = list.error ? [] : list.data?.items ?? [];
  const total = list.error ? 0 : list.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const go = (v: TicketView) => { setView(v); setPage(1); };

  return (
    <>
      {tiles && (
        <div className="kpis">
          <KpiTile label={t("kpi.open")} value={s ? num(s.open) : "…"} sub="Open · In Progress" icon="ticket" {...(part("tickets", TAB_PART.open) ? { onClick: () => go("open") } : {})} />
          <KpiTile label={t("kpi.late")} value={s ? num(s.late) : "…"} sub={t("kpi.lateSub")} icon="alert" tone="bad" {...(part("tickets", "tabLate") ? { onClick: () => go("late") } : {})} />
          <KpiTile label={t("kpi.avgReply")} value={s?.avgReplyMinutes != null ? t("minutes", { n: num(s.avgReplyMinutes) }) : "—"} sub={dept ? t("kpi.avgReplySub", { department: serverText(dept) }) : ""} icon="clock" tone="warn" />
          <KpiTile label={t("kpi.closed")} value={s ? num(s.closed) : "…"} sub={t("kpi.closedSub")} icon="check" tone="ok" {...(part("tickets", "tabClosed") ? { onClick: () => go("closed") } : {})} />
        </div>
      )}
      <div className="row">
        {shown && <Tabs value={shown} onChange={go} items={tabs} />}
        <span className="spacer" />
        <button className="btn ghost" onClick={() => setSelfReq("leave")}><Icon name="calendar" />{tl("leaves.request")}</button>
        <button className="btn ghost" onClick={() => setSelfReq("outside")}><Icon name="pin" />{tl("leaves.outside")}</button>
        {canNew && <button className="btn fab-twin" onClick={() => setCreating(true)}><Icon name="plus" />{t("newTicket")}</button>}
      </div>
      {me && !shown && <Note kind="warn">{t("tabsClosed")}</Note>}
      {shown && <>
      {/* «فلاتري»: the search and both filters, with the tab they were picked on (a tab alone is one click already) */}
      <SavedFilters page="tickets" value={{ view: (q || assignee || department) && view !== "mine" ? view : undefined, q, assignee, department }}
        onPick={(v) => { setView((v.view as TicketView | undefined) ?? "mine"); setQ(v.q ?? ""); setAssignee(v.assignee ?? ""); setDepartment(v.department ?? ""); setPage(1); }} />
      <div className="toolbar">
        <label className="search"><Icon name="search" /><input type="search" placeholder={t("searchPlaceholder")} value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label={t("searchLabel")} /></label>
        <select value={assignee} onChange={(e) => { setAssignee(e.target.value); setPage(1); }} aria-label={t("filters.assignee")} style={{ width: "auto" }}>
          <option value="">{t("filters.anyAssignee")}</option>
          {options?.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select value={department} onChange={(e) => { setDepartment(e.target.value); setPage(1); }} aria-label={t("filters.department")} style={{ width: "auto" }}>
          <option value="">{t("filters.anyDepartment")}</option>
          {options?.departments.map((d) => <option key={d} value={d}>{serverText(d)}</option>)}
        </select>
      </div>
      {list.error && <Note kind="warn">{list.error.message}</Note>}
      <div className="tk-list">
        {items.length ? items.map((tk) => (
          <article key={tk.id} className={`tk ${tk.late ? "late" : ""}`} onClick={() => setOpen(tk.id)} onKeyDown={(e) => e.key === "Enter" && setOpen(tk.id)} tabIndex={0} role="button">
            <div className="tk-side"><Avatar id={tk.from.id} name={tk.from.name} /></div>
            <div className="tk-main">
              <div className="row"><b className="spacer">{tk.title}</b><TicketChips t={tk} /></div>
              <small>{t("rowMeta", { code: tk.code, from: tk.from.name, department: tk.forDepartment ? serverText(tk.department) : tk.assignees.map((a) => a.name).join(listSep()), ago: ago(tk.createdAt), events: num(tk.events) })}{tk.late && <> · <b className="bad-t">{t("lateEscalated")}</b></>}</small>
            </div>
          </article>
        )) : <Empty text={t("empty")} icon="ticket" />}
      </div>
      {pages > 1 && (
        <div className="row end">
          <button className="btn ghost sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t("prev")}</button>
          <span className="hint">{page} / {pages}</span>
          <button className="btn ghost sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>{t("next")}</button>
        </div>
      )}
      </>}
      <Note>{t("slaNote")}</Note>
      {can("reports") && part("tickets", "secResponse") && <ResponseRate />}
      {canNew && <Fab onClick={() => setCreating(true)} label={t("newTicket")} />}
      {selfReq && <LeaveAskModal kind={selfReq} onClose={() => setSelfReq(null)} />}
      {creating && <NewTicket onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); setOpen(id); }} />}
      {open && <TicketDrawer id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

/** M-06 6.1 · per department: the share closed in its SLA (the KPI line) and the average first reply. */
function ResponseRate() {
  const t = useTranslations("tickets.page");
  const tr = useTranslations("tickets.rate");
  const [month, setMonth] = useState("");
  const r = useSlaReport(month, true).data;
  const rows = r?.rows ?? [];
  return (
    <Card title={tr("title")} icon="chart" sub={tr("sub")}
      extra={<input type="month" value={month || r?.month || ""} onChange={(e) => setMonth(e.target.value)} aria-label={tr("month")} style={{ width: "auto" }} />}>
      <div className="hbars">
        {rows.map((d) => (
          <div className="hb" key={d.department}>
            <span className="hb-l">{serverText(d.department)}<small>{tr("counts", { total: num(d.total), inSla: num(d.closedInSla) })}</small></span>
            <div className={`bar ${d.percent != null && d.percent < 90 ? "bad" : ""}`}><i style={{ width: `${d.percent ?? 0}%` }} /></div>
            <span className="hb-v">{d.percent != null ? `${d.percent}%` : "—"} · {d.avgReplyMinutes != null ? t("minutes", { n: num(d.avgReplyMinutes) }) : "—"}</span>
          </div>
        ))}
      </div>
    </Card>
  );
}

/** Demo «تذكرة جديدة»: a type with its own department (HR Letter, نزاع…) fixes the department (M-06 2.2). */
function NewTicket({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const tr = useTranslations("tickets.new");
  const run = useAction();
  const refresh = useRefreshTickets();
  const options = useTicketOptions().data;
  const [type, setType] = useState("request");
  const [toPeople, setToPeople] = useState(false); // 15 Nov: named people instead of the whole department
  const [people, setPeople] = useState<string[]>([]);
  const fixed = options?.types.find((t) => t.key === type)?.department ?? null;
  return (
    <Modal title={tr("title")} onClose={onClose}>
      <form className="grid" onSubmit={onFormSubmit((f) => run(async () => {
        const body = { type, priority: f.get("priority"), title: f.get("title"), ...(toPeople ? { assigneeIds: people } : fixed ? {} : { department: f.get("department") }) };
        const t = await api.post<{ id: string; code: string }>("/tickets", body);
        await refresh();
        onCreated(t.id);
      }, tr("sent")))}>
        <Field label={tr("type")} wide>
          <select value={type} onChange={(e) => setType(e.target.value)}>
            {options?.types.map((t) => <option key={t.key} value={t.key}>{t.department ? tr("typeWithDept", { label: serverText(t.label), department: serverText(t.department), hours: t.slaHours }) : serverText(t.label)}</option>)}
          </select>
        </Field>
        <Field label={tr("to")}>
          <select value={toPeople ? "people" : "department"} onChange={(e) => setToPeople(e.target.value === "people")}>
            <option value="department">{tr("toDepartment")}</option>
            <option value="people">{tr("toPeople")}</option>
          </select>
        </Field>
        {toPeople ? <Field label={tr("people")} req wide><PeoplePicker value={people} onChange={setPeople} /></Field> : <Field label={tr("department")} req>
          {fixed
            ? <select disabled value={fixed}><option>{serverText(fixed)}</option></select>
            : <select name="department" required>{options?.departments.map((d) => <option key={d} value={d}>{serverText(d)}</option>)}</select>}
        </Field>}
        <Field label={tr("priority")}>
          <select name="priority" defaultValue="normal"><option value="normal">{tr("normal")}</option><option value="high">{tr("high")}</option></select>
        </Field>
        <Field label={tr("request")} req wide><textarea name="title" required minLength={3} /></Field>
        <div className="row end wide">
          <span className="hint spacer">{tr("slaHint")}</span>
          <button className="btn" disabled={toPeople && !people.length}><Icon name="send" />{tr("send")}</button>
        </div>
      </form>
    </Modal>
  );
}
