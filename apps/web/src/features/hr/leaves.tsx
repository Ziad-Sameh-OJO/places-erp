"use client";
import { useNewParam } from "@/lib/new-param";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { LeaveBalancesView, LeaveCalendarView, LeaveView, MyLeaves } from "@places/contracts";
import { DateInput, Card, Chip, Empty, ExportButton, Field, Icon, Modal, Note, Table, onFormSubmit, useAction, useConfirm } from "@/components/ui";
import { FileUpload } from "@/components/file-upload";
import { useTranslations } from "next-intl";
import { api } from "@/lib/api";
import { useMe } from "@/lib/me";
import { serverText } from "@/lib/server-text";
import { ExcusesCard } from "./excuses";
import { OUTSIDE_REQUESTS } from "@places/domain";

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
const TONE: Record<LeaveView["status"], "warn" | "info" | "bad" | "ok"> = { PENDING_TL: "warn", APPROVED_BY_TL: "info", REJECTED: "bad", CLOSED_BY_HR: "ok" };
const useRefresh = () => { const qc = useQueryClient(); return () => qc.invalidateQueries({ queryKey: ["hr"] }); };
const range = (l: LeaveView) => (l.from === l.to ? l.from : `${l.from} → ${l.to}`);

/** «إجازاتي» (7.5) on the profile: my balances, my requests, and «طلب إجازة» (sick / emergency after return, with a document). */
const useMyLeaves = () => useQuery({ queryKey: ["hr", "leaves", "mine"], queryFn: () => api.get<MyLeaves>("/hr/leaves/mine"), retry: false });

export function MyLeavesCard() {
  const tr = useTranslations("hr");
  const q = useMyLeaves();
  const [ask, setAsk] = useState(false);
  useNewParam("leave", () => setAsk(true)); // «جديد ← طلب إجازة» from any page (0.16)
  if (q.isError) return null; // no employee file (e.g. a system account)
  if (!q.data) return null;
  const d = q.data;
  return (
    <Card title={tr("leaves.mine")} icon="calendar" sub={tr("leaves.mineSub")} extra={<button className="btn sm" onClick={() => setAsk(true)}><Icon name="plus" />{tr("leaves.request")}</button>}>
      <div className="kpis sm">{d.balances.map((b) => <div key={b.type} className="kpi"><span>{serverText(b.type)}</span><strong>{b.left}</strong><small>{tr("leaves.balanceOf", { total: b.total, used: b.used })}</small></div>)}</div>
      <Table head={[tr("common.type"), tr("leaves.days"), tr("leaves.duration"), tr("common.status")]} empty={tr("leaves.noRequests")}
        rows={d.items.map((l) => [serverText(l.type), l.days, range(l), <span key="s"><Chip tone={TONE[l.status]}>{serverText(l.statusLabel)}</Chip>{l.rejectReason && <span className="sub">{l.rejectReason}</span>}</span>])} />
      {ask && <LeaveAskModal onClose={() => setAsk(false)} />}
    </Card>
  );
}

/**
 * «طلب إجازة» — the same form on the profile and on the tickets page (8.5, demo tickets.js selfReq). `kind` narrows
 * the types: "leave" = the leaves, "outside" = «شغل من بره / عذر غياب»; none = all of them (the profile).
 */
export function LeaveAskModal({ kind, onClose }: { kind?: "leave" | "outside"; onClose: () => void }) {
  const tr = useTranslations("hr");
  const q = useMyLeaves();
  const [type, setType] = useState("");
  const [doc, setDoc] = useState<string | null>(null);
  const run = useAction();
  const refresh = useRefresh();
  const outside = (name: string) => (OUTSIDE_REQUESTS as readonly string[]).includes(name);
  const types = (q.data?.types ?? []).filter((t) => !kind || (kind === "outside") === outside(t.name));
  const title = kind === "outside" ? tr("leaves.outsideTitle") : tr("leaves.request");
  if (q.isError) return <Modal title={title} onClose={onClose}><Note kind="warn">{tr("leaves.noFile")}</Note></Modal>;
  const after = types.find((t) => t.name === (type || types[0]?.name))?.afterReturn;
  const submit = onFormSubmit(async (f) => run(async () => {
    await api.post("/hr/leaves", { type: f.get("type"), from: f.get("from"), to: f.get("to"), ...(f.get("reason") ? { reason: f.get("reason") } : {}), ...(doc ? { documentId: doc } : {}) });
    await refresh(); onClose();
  }, tr("leaves.sentToTl")));
  return (
    <Modal title={title} onClose={onClose}>
      <form className="grid" onSubmit={submit}>
        <Field label={tr("common.type")} req><select name="type" value={type || types[0]?.name || ""} onChange={(e) => setType(e.target.value)}>{types.map((t) => <option key={t.name} value={t.name}>{serverText(t.name)}</option>)}</select></Field>
        <Field label={tr("common.from")} req><DateInput name="from" required {...(after ? { max: today() } : { min: today() })} /></Field>
        <Field label={tr("common.to")} req><DateInput name="to" required /></Field>
        <Field label={tr("common.reason")} wide><input name="reason" maxLength={300} /></Field>
        {after && <div className="wide"><Note>{tr("leaves.afterReturn")}</Note><FileUpload kind="pdf" label={tr("leaves.document")} onUploaded={(f) => setDoc(f.id)} />{doc && <Chip tone="ok">{tr("leaves.documentUploaded")}</Chip>}</div>}
        <div className="row end wide"><button type="button" className="btn ghost" onClick={onClose}>{tr("common.cancel")}</button><button className="btn">{tr("leaves.send")}</button></div>
      </form>
    </Modal>
  );
}

/**
 * «الإجازات» (7.5 · 7.6, demo hr.js leaves()): the requests waiting for me, «مين إجازة النهارده» and the month's calendar.
 * `office`: on the Office Manager's «حسابي», only HR employees' own requests waiting for her (client 29/11).
 */
export function Leaves({ office = false }: { office?: boolean }) {
  const t = useTranslations("hr");
  const list = useQuery({ queryKey: ["hr", "leaves", office ? "office" : "list"], queryFn: () => api.get<LeaveView[]>(office ? "/hr/leaves/office" : "/hr/leaves") });
  const [month, setMonth] = useState(today().slice(0, 7));
  const cal = useQuery({ queryKey: ["hr", "leaves", "cal", month], queryFn: () => api.get<LeaveCalendarView>(`/hr/leaves/calendar?month=${month}`), enabled: !office });
  const [reject, setReject] = useState<LeaveView | null>(null);
  const run = useAction();
  const ask = useConfirm();
  const refresh = useRefresh();
  if (!list.data) return office ? null : <Empty text={t("common.loading")} icon="clock" />;
  const approve = async (l: LeaveView) => (await ask({ verb: "approve" })) && run(async () => { await api.post(`/hr/leaves/${l.id}/approve`); await refresh(); }, l.canDecide === "tl" ? t("common.approvedToHr") : t("leaves.recordedOk"));
  const openDoc = (l: LeaveView) => run(async () => { window.open((await api.get<{ url: string }>(`/hr/leaves/${l.id}/document`)).url, "_blank", "noopener"); });
  const mine = list.data.filter((l) => l.canDecide), rest = list.data.filter((l) => !l.canDecide);
  const row = (l: LeaveView) => [<b key="n">{l.name}</b>, serverText(l.type), range(l), l.days, <span key="r">{l.reason ?? "—"}{l.hasDocument && !office && <button type="button" className="btn ghost sm" onClick={() => void openDoc(l)}><Icon name="download" />{t("leaves.doc")}</button>}</span>,
    <span key="s"><Chip tone={TONE[l.status]}>{serverText(l.statusLabel)}</Chip>{l.rejectReason && <span className="sub">{t("leaves.rejectedBecause", { reason: l.rejectReason })}</span>}</span>,
    l.canDecide ? <span key="a" className="row"><button className="btn sm" onClick={() => void approve(l)}>{l.canDecide === "hr" ? t("leaves.record") : t("common.approve")}</button>{l.canDecide !== "hr" && <button className="btn ghost sm" onClick={() => setReject(l)}>{t("common.reject")}</button>}</span> : ""];
  const head = [t("common.employee"), t("common.type"), t("leaves.duration"), t("leaves.daysShort"), t("common.reason"), t("common.status"), ""];
  return (
    <>
      {mine.length > 0 && <Card title={t("leaves.awaiting")} icon="calendar" className="attn" extra={<Chip tone="warn">{mine.length}</Chip>} sub={t("leaves.awaitingSub")}>
        <Table head={head} rows={mine.map(row)} /></Card>}
      <ExcusesCard office={office} />
      {!office && <div className="cols wide">
        <Card title={t("leaves.requests")} icon="list"><Table head={head} empty={t("leaves.noRequests")} rows={rest.map(row)} /></Card>
        <Card title={t("leaves.offToday")} icon="users">
          <div className="row">{cal.data?.today.length ? cal.data.today.map((x) => <Chip key={x.employeeId} tone="warn">{t("leaves.offUntil", { name: x.name, type: serverText(x.type), to: x.to })}</Chip>) : <span className="hint">{t("leaves.nobody")}</span>}</div>
          <div className="row"><input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label={t("common.month")} /></div>
          {cal.data && <MonthGrid month={month} byDay={cal.data.byDay} />}
        </Card>
      </div>}
      {reject && (
        <Modal title={t("leaves.rejectTitle")} onClose={() => setReject(null)}>
          <form className="grid" onSubmit={onFormSubmit(async (f) => (await ask({ verb: "reject" })) && run(async () => { await api.post(`/hr/leaves/${reject.id}/reject`, { reason: f.get("reason") }); await refresh(); setReject(null); }, t("leaves.rejectedOk")))}>
            <Field label={t("leaves.rejectReason")} req wide><input name="reason" required minLength={2} /></Field>
            <div className="row end wide"><button className="btn danger">{t("leaves.rejectBtn")}</button></div>
          </form>
        </Modal>
      )}
    </>
  );
}

/** The demo's U.calendar: a month, weeks starting Saturday, who's off each day. */
function MonthGrid({ month, byDay }: { month: string; byDay: LeaveCalendarView["byDay"] }) {
  const tr = useTranslations("hr");
  const y = Number(month.slice(0, 4)), m = Number(month.slice(5, 7));
  const first = new Date(Date.UTC(y, m - 1, 1)), days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 1) % 7, t = today();
  return (
    <div className="cal">
      <div className="cal-head">{(["sat", "sun", "mon", "tue", "wed", "thu", "fri"] as const).map((x) => <span key={x}>{tr(`leaves.week.${x}`)}</span>)}</div>
      <div className="cal-grid">
        {Array.from({ length: lead }, (_, i) => <div key={`o${i}`} className="cal-cell off" />)}
        {Array.from({ length: days }, (_, i) => {
          const iso = `${month}-${String(i + 1).padStart(2, "0")}`, items = byDay[iso] ?? [];
          return <div key={iso} className={`cal-cell ${iso === t ? "today" : ""}`}><span className="cal-d">{i + 1}</span>
            {items.slice(0, 3).map((x, j) => <span key={j} className="cal-item warn" title={`${x.name} · ${serverText(x.type)}`}>{x.name.split(" ")[0]}</span>)}{items.length > 3 && <small>+{items.length - 3}</small>}</div>;
        })}
      </div>
    </div>
  );
}

/** 7.6 · «تقرير الأرصدة» (exportable): per person — the annual balance, taken between the two dates, what's left. */
export function LeaveBalances() {
  const tr = useTranslations("hr");
  const { part } = useMe(); // client 16/12: «التصدير» is a part of its own
  // dates instead of a month (16 Nov): from the 1st of this month to today by default
  const [from, setFrom] = useState(`${today().slice(0, 7)}-01`);
  const [to, setTo] = useState(today());
  const query = new URLSearchParams({ from, to });
  const q = useQuery({ queryKey: ["hr", "leaves", "balances", from, to], queryFn: () => api.get<LeaveBalancesView>(`/hr/leaves/balances?${query}`) });
  const d = q.data;
  return (
    <>
      <div className="toolbar">
        <label className="date-f"><span>{tr("common.from")}</span><DateInput value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
        <label className="date-f"><span>{tr("common.to")}</span><DateInput value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
        <span className="spacer" />
        {part("hr", "btnExport") && <ExportButton module="hr" path="/hr/leaves/balances/export" query={query} filename={tr("leaves.balancesFile", { from, to })} />}</div>
      {!d ? <Empty text={tr("common.loading")} icon="clock" /> : (
        <Table head={[tr("common.employee"), tr("common.department"), ...d.types.map((t) => tr("leaves.balanceHead", { type: serverText(t) }))]} empty={tr("common.noEmployees")}
          rows={d.rows.map((r) => [<b key="n">{r.name}</b>, serverText(r.department), ...d.types.map((t) => { const x = r.byType[t]; return x ? tr("leaves.balanceCell", { month: x.month, left: x.left, total: x.total }) : "—"; })])} />
      )}
    </>
  );
}
