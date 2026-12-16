"use client";
import { useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AttendanceDayView, AttendanceHistoryView, AttendanceRowView, DayDecision, EmployeesView, FingerprintRow, WeeklyDelayView } from "@places/contracts";
import { DateInput, Card, Chip, Empty, ExportButton, Field, Icon, ImportDialog, Modal, Note, Table, onFormSubmit, useAction } from "@/components/ui";
import { KpiTile } from "@/components/blocks";
import { api } from "@/lib/api";
import { useFields, useMe } from "@/lib/me";
import { useTranslations } from "next-intl";
import { dateLocale, money } from "@/lib/format";
import { serverText } from "@/lib/server-text";
import { OneOnOneTab, PenaltyForm } from "./people-care";

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
const shift = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dayName = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(dateLocale(), { weekday: "short", day: "numeric", month: "short" });
const tone = (deduction: number, late: number) => (deduction >= 1 ? "bad" : deduction > 0 ? "warn" : late > 0 ? "info" : "ok");
const useRefresh = () => { const qc = useQueryClient(); return () => qc.invalidateQueries({ queryKey: ["hr"] }); };
const useEmployees = () => useQuery({ queryKey: ["hr", "employees", ""], queryFn: () => api.get<EmployeesView>("/hr/employees") });
const STATUS_TONE = { present: "ok", late: "warn", absent: "bad", off: "info", none: "bad" } as const;
/** «الموظفين النهارده»: a day's row, or someone who hasn't punched (no row yet). */
type BoardRow = Pick<AttendanceRowView, "employeeId" | "name" | "department"> & { row: AttendanceRowView | null };

/** M-05 · «حضور النهارده» (7.2 · 7.12, demo hr.js att()): the day's fingerprints through the tiers, who didn't check in, the sheet upload and the names to link. */
export function AttendanceToday() {
  const t = useTranslations("hr");
  const { can, part, me } = useMe();
  // client 16/12 (Nancy): the tab's buttons are parts of their own (the API refuses them when closed)
  const edits = can("hr", "edit") && part("hr", "btnAttendance");
  const uploads = can("hr", "import") && part("hr", "btnAttendanceUpload");
  const penalizes = can("hr", "approve") && part("hr", "btnPenalty");
  const amounts = useFields("hr").shows("deductionAmount"); // M-09: a hidden amount isn't shown (the API blanks it)
  const [day, setDay] = useState(today());
  const [q, setQ] = useState("");
  const [upload, setUpload] = useState(false);
  const [entry, setEntry] = useState<{ employeeId: string; name: string; checkIn?: string } | null>(null);
  const [present, setPresent] = useState<{ employeeId: string; name: string } | null>(null);
  const [penalty, setPenalty] = useState<string | null>(null);
  const [one, setOne] = useState<{ employeeId: string; name: string } | null>(null);
  const run = useAction();
  const refresh = useRefresh();
  const v = useQuery({ queryKey: ["hr", "attendance", day], queryFn: () => api.get<AttendanceDayView>(`/hr/attendance/day?day=${day}`), placeholderData: keepPreviousData });
  const emps = useEmployees();
  const d = v.data;
  const link = (id: string, employeeId: string, name: string) => run(async () => { await api.post(`/hr/attendance/unmatched/${id}/link`, { employeeId }); await refresh(); }, t("attendance.linked", { name }));
  // HR, 15 Nov · one list: the day's rows (HR's decisions among them) and who hasn't punched yet
  const board: BoardRow[] = [...(d?.rows.map((r) => ({ employeeId: r.employeeId, name: r.name, department: r.department, row: r })) ?? []), ...(d?.missing.map((m) => ({ ...m, row: null })) ?? [])]
    .filter((b) => !q || b.name.includes(q)).sort((a, b) => a.name.localeCompare(b.name, "ar"));
  const decide = (employeeId: string, name: string, decision: DayDecision, checkIn?: string) =>
    run(async () => { await api.post("/hr/attendance/decide", { employeeId, day, decision, ...(checkIn ? { checkIn } : {}) }); await refresh(); }, t("attendance.decidedOk", { name }));
  const pick = (b: BoardRow, v: string) => {
    if (v === "present") setPresent({ employeeId: b.employeeId, name: b.name });
    else if (v === "record") setEntry({ employeeId: b.employeeId, name: b.name });
    else void decide(b.employeeId, b.name, v as DayDecision);
  };
  return (
    <>
      {d && d.unmatched.length > 0 && edits && (
        <Card title={t("attendance.unmatchedTitle")} icon="alert" className="attn" extra={<Chip tone="warn">{d.unmatched.length}</Chip>} sub={t("attendance.unmatchedSub")}>
          {d.unmatched.map((u) => (
            <div key={u.id} className="line-item"><span><b>{u.name}</b> · {u.day} · {u.checkIn ?? "—"}</span>
              <select defaultValue="" aria-label={t("attendance.linkAria")} onChange={(e) => { const emp = emps.data?.items.find((x) => x.id === e.target.value); if (emp) void link(u.id, emp.id, emp.name); }}>
                <option value="" disabled>{t("attendance.linkTo")}</option>{emps.data?.items.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select></div>
          ))}
        </Card>
      )}
      <Note>{t("attendance.sourcesNote")}</Note>
      {d && <div className="kpis">
        <KpiTile label={t("attendance.present")} value={d.totals.present} sub={d.working ? t("attendance.presentOf", { total: d.rows.length + d.missing.length }) : d.holiday ? serverText(d.holiday) : t("attendance.dayOff")} icon="fingerprint" tone="ok" />
        <KpiTile label={t("attendance.late")} value={d.totals.late} sub={t("attendance.lateSub")} icon="clock" tone="warn" />
        <KpiTile label={t("attendance.missing")} value={d.missing.length} sub={d.working ? t("attendance.workDay") : t("attendance.notWorkDay")} icon="alert" {...(d.missing.length ? { tone: "bad" as const } : {})} />
        {amounts && <KpiTile label={t("attendance.dayDeductions")} value={money(d.totals.deductions)} sub={t("attendance.dayDeductionsSub")} icon="wallet" />}
      </div>}
      <div className="toolbar">
        {part("hr", "btnExport") && <ExportButton module="hr" path="/hr/attendance/export" query={new URLSearchParams(q ? { day, q } : { day })} filename={t("attendance.exportFile", { day })} label={t("attendance.export")} />}
        {/* ‹ day › stay together, also on a phone */}
        <div className="day-step">
          <button className="btn ghost sm" onClick={() => setDay(shift(day, -1))} aria-label={t("attendance.prevDay")}>‹</button>
          <label className="date-f"><span>{t("common.day")}</span><DateInput value={day} max={today()} onChange={(e) => e.target.value && setDay(e.target.value)} /></label>
          <button className="btn ghost sm" onClick={() => setDay(shift(day, 1))} disabled={day >= today()} aria-label={t("attendance.nextDay")}>›</button>
        </div>
        <label className="search"><Icon name="search" /><input type="search" placeholder={t("attendance.searchName")} value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <span className="spacer" />
        {uploads && <button className="btn" onClick={() => setUpload(true)}><Icon name="upload" />{t("attendance.uploadSheet")}</button>}
      </div>
      {!d ? <Empty text={t("common.loading")} icon="clock" /> : <>
        {d.holiday && <Note kind="ok">{t("attendance.holidayNote", { day: dayName(d.day), holiday: serverText(d.holiday) })}</Note>}
        <Card title={t("attendance.boardTitle")} icon="users" sub={t("attendance.boardSub")}>
        <Table head={[t("common.employee"), "Check-in", "Check-out", t("common.lateMinutes"), t("common.status"), t("common.deduction"), ""]} empty={t("attendance.emptyDay")}
          rows={board.map(({ row: r, ...b }) => [
            <span key="n"><b>{b.name}</b><span className="sub">{serverText(b.department)}{r?.fixedSchedule ? ` · ${t("attendance.specialSchedule", { schedule: r.fixedSchedule })}` : ""}{r?.customTiers ? ` · ${t("attendance.customTiers")}` : ""}</span></span>,
            // 7.3: HR sees the Visit that started the day and the real fingerprint, both
            r?.visitAt ? <span key="i">Showing {r.visitAt}{r.checkIn && <span className="sub">{t("attendance.fingerprinted", { time: r.checkIn })}</span>}</span> : r?.checkIn ?? "—",
            r?.checkOut ?? "—", r?.lateMinutes ? t("common.minutes", { n: r.lateMinutes }) : "—",
            <span key="s"><Chip tone={STATUS_TONE[r?.status ?? "none"]}>{t(`attendance.st.${r?.status ?? "none"}`)}</Chip>{r && <span className="sub">{serverText(r.label)}</span>}</span>,
            r?.deduction ? <span key="d">{r.deduction === 1 ? t("common.fullDay") : r.deduction === 0.5 ? t("common.halfDay") : r.deduction === 0.25 ? t("common.quarterDay") : t("attendance.days", { n: r.deduction })}{amounts && <span className="sub">{money(r.deductionAmount)}</span>}</span> : r?.confirmForgot ? t("attendance.awaitingConfirm") : "—",
            <span key="e" className="row">
              {r?.confirmForgot && penalizes && me?.scope === "all" && <button className="btn sm" onClick={() => void run(async () => { await api.post(`/hr/attendance/${r.id}/confirm-forgot`, {}); await refresh(); }, t("attendance.confirmedOk"))}>{t("attendance.confirmBtn")}</button>}
              {/* HR, 15 Nov: who didn't punch (or was decided already) gets HR's decision; a real fingerprint is corrected with «عدّل» */}
              {edits && d.working && (!r || r.decided) && (
                <select value="" aria-label={t("attendance.decideAria", { name: b.name })} onChange={(e) => e.target.value && pick({ ...b, row: r }, e.target.value)}>
                  <option value="">{r?.decided ? t(`attendance.st.${r.status}`) : t("attendance.decide")}</option>
                  {(["present", "absent", "off", "record"] as const).map((k) => <option key={k} value={k}>{t(`attendance.dec.${k}`)}</option>)}
                </select>
              )}
              {edits && r && !r.decided && <button className="btn ghost sm" onClick={() => setEntry({ employeeId: r.employeeId, name: r.name, ...(r.checkIn ? { checkIn: r.checkIn } : {}) })}>{t("common.edit")}</button>}
              {penalizes && <button className="btn ghost sm" onClick={() => setPenalty(b.employeeId)}>{t("attendance.penaltyBtn")}</button>}
              {b.employeeId !== me?.employeeId && <button className="btn ghost sm" onClick={() => setOne({ employeeId: b.employeeId, name: b.name })}>1-to-1</button>}
            </span>,
          ])} />
        </Card>
      </>}
      <Note>{t("attendance.tiersNote")}</Note>
      {upload && <ImportDialog<FingerprintRow> title={t("attendance.uploadSheet")} path="/hr/attendance/import" template={t("attendance.template")}
        columns={[["name", t("attendance.colName")], ["day", t("attendance.colDate")], ["checkIn", t("attendance.colIn")], ["checkOut", t("attendance.colOut")]]} onDone={() => { setUpload(false); void refresh(); }} onClose={() => setUpload(false)} />}
      {present && (
        <Modal title={`${present.name} · ${day}`} onClose={() => setPresent(null)}>
          <form className="grid" onSubmit={onFormSubmit(async (f) => { await decide(present.employeeId, present.name, "present", String(f.get("checkIn") || "") || undefined); setPresent(null); })}>
            <Field label="Check-in"><input name="checkIn" type="time" /></Field>
            <Note>{t("attendance.presentNote")}</Note>
            <div className="row end wide"><button type="button" className="btn ghost" onClick={() => setPresent(null)}>{t("common.cancel")}</button><button className="btn">{t("common.save")}</button></div>
          </form>
        </Modal>
      )}
      {penalty && <Modal title={t("attendance.penaltyBtn")} onClose={() => setPenalty(null)}><PenaltyForm employeeId={penalty} onDone={() => setPenalty(null)} /></Modal>}
      {one && <Modal title={`${one.name} · 1-to-1`} onClose={() => setOne(null)}><OneOnOneTab employeeId={one.employeeId} /></Modal>}
      {entry && (
        <Modal title={`${entry.name} · ${day}`} onClose={() => setEntry(null)}>
          <form className="grid" onSubmit={onFormSubmit(async (f) => run(async () => {
            await api.put("/hr/attendance", { employeeId: entry.employeeId, day, checkIn: f.get("checkIn"), ...(f.get("checkOut") ? { checkOut: f.get("checkOut") } : {}) });
            await refresh(); setEntry(null);
          }, t("common.recorded")))}>
            <Field label="Check-in" req><input name="checkIn" type="time" defaultValue={entry.checkIn ?? ""} required /></Field>
            <Field label="Check-out"><input name="checkOut" type="time" /></Field>
            <Note>{t("attendance.entryNote")}</Note>
            <div className="row end wide"><button type="button" className="btn ghost" onClick={() => setEntry(null)}>{t("common.cancel")}</button><button className="btn">{t("common.save")}</button></div>
          </form>
        </Modal>
      )}
    </>
  );
}

/** «التاريخ» (7.10, demo history()): one person over a period, day by day, with the totals. */
export function AttendanceHistory() {
  const t = useTranslations("hr");
  const amounts = useFields("hr").shows("deductionAmount");
  const emps = useEmployees();
  const [emp, setEmp] = useState("");
  const [from, setFrom] = useState(`${today().slice(0, 7)}-01`);
  const [to, setTo] = useState(today());
  const qs = new URLSearchParams({ from, to, ...(emp ? { employeeId: emp } : {}) }).toString();
  const h = useQuery({ queryKey: ["hr", "history", qs], queryFn: () => api.get<AttendanceHistoryView>(`/hr/attendance/history?${qs}`), enabled: !!emp, placeholderData: keepPreviousData });
  return (
    <>
      <div className="toolbar">
        <select value={emp} onChange={(e) => setEmp(e.target.value)} aria-label={t("common.employee")}><option value="">{t("common.pickEmployee")}</option>{emps.data?.items.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select>
        <label className="date-f"><span>{t("common.from")}</span><DateInput value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="date-f"><span>{t("common.to")}</span><DateInput value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      {!emp ? <Empty text={t("history.pick")} icon="fingerprint" /> : !h.data ? <Empty text={t("common.loading")} icon="clock" /> : <>
        <div className="kpis sm">
          <KpiTile label={t("common.lateMinutes")} value={t("common.minutes", { n: h.data.totals.late })} icon="clock" tone="warn" />
          <KpiTile label={t("common.deductionDays")} value={h.data.totals.deductionDays} icon="alert" tone="bad" />
          {amounts && <KpiTile label={t("common.deductionAmount")} value={money(h.data.totals.deductions)} icon="wallet" />}
        </div>
        <Table head={[t("common.day"), "Check-in", "Check-out", t("common.lateMinutes"), t("common.status"), t("common.deduction")]} empty={t("history.empty")}
          rows={h.data.rows.map((r) => [dayName(r.day), r.checkIn ?? "—", r.checkOut ?? "—", r.lateMinutes ? t("common.minutes", { n: r.lateMinutes }) : "—", <Chip key="s" tone={tone(r.deduction, r.lateMinutes)}>{serverText(r.label)}</Chip>, r.deduction ? (amounts ? money(r.deductionAmount) : r.deduction === 1 ? t("common.fullDay") : r.deduction === 0.5 ? t("common.halfDay") : t("common.quarterDay")) : "—"])} />
      </>}
    </>
  );
}

/** «Weekly Delay» (7.10, demo delay()): every minute after 11:16 per person per day, the period and the most late first. */
export function WeeklyDelay() {
  const t = useTranslations("hr");
  const [preset, setPreset] = useState<"week" | "2w" | "custom">("week");
  const [cf, setCf] = useState(shift(today(), -13));
  const [ct, setCt] = useState(today());
  const from = preset === "week" ? shift(today(), -6) : preset === "2w" ? shift(today(), -13) : cf, to = preset === "custom" ? ct : today();
  const v = useQuery({ queryKey: ["hr", "delay", from, to], queryFn: () => api.get<WeeklyDelayView>(`/hr/attendance/weekly-delay?from=${from}&to=${to}`), placeholderData: keepPreviousData });
  const d = v.data, max = Math.max(1, ...(d?.people.map((p) => p.total) ?? [1]));
  return (
    <>
      <div className="toolbar">
        <div className="seg" role="group">{([["week", t("delay.thisWeek")], ["2w", t("delay.twoWeeks")], ["custom", t("delay.custom")]] as const).map(([k, l]) => <button key={k} aria-pressed={preset === k} onClick={() => setPreset(k)}>{l}</button>)}</div>
        {preset === "custom" && <><label className="date-f"><span>{t("common.from")}</span><DateInput value={cf} onChange={(e) => setCf(e.target.value)} /></label><label className="date-f"><span>{t("common.to")}</span><DateInput value={ct} onChange={(e) => setCt(e.target.value)} /></label></>}
      </div>
      {!d ? <Empty text={t("common.loading")} icon="clock" /> : (
        <div className="tbl-wrap"><table className="heat"><thead><tr><th>{t("common.employee")}</th>{d.days.map((x) => <th key={x} className="n">{dayName(x)}</th>)}<th>{t("delay.period")}</th><th>{t("delay.allTime")}</th></tr></thead>
          <tbody>{d.people.map((p) => (
            <tr key={p.employeeId}><td>{p.name}</td>
              {d.days.map((x) => { const c = p.byDay[x]; return <td key={x} className={`n hc ${!c ? "" : c.late > 30 ? "h3" : c.late > 10 ? "h2" : c.late > 0 ? "h1" : "h0"}`} title={c ? serverText(c.label) : undefined}>{c ? c.late : "·"}</td>; })}
              <td><div className="cell-bar"><b className="num">{t("common.minutes", { n: p.total })}</b><div className={`bar ${p.total > 60 ? "bad" : p.total > 20 ? "warn" : ""}`}><i style={{ width: `${(p.total / max) * 100}%` }} /></div></div></td><td className="n">{t("common.minutes", { n: p.allTime })}</td></tr>
          ))}</tbody></table></div>
      )}
      <Note>{t("delay.note")}</Note>
    </>
  );
}
