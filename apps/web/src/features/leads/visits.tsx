"use client";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { LeadDetail, VisitRow, VisitUnit } from "@places/contracts";
import { stageLabel } from "@places/domain";
import { Chip, DateInput, Empty, Field, Icon, Modal, onFormSubmit, useAction } from "@/components/ui";
import { useMe } from "@/lib/me";
import { api } from "@/lib/api";
import { dateLocale } from "@/lib/format";
import { useRefreshLead } from "./use-lead";
import { unitName } from "./unit-journey";

type Kind = VisitRow["kind"];

/**
 * Demo «الزيارات» (1.9, M-01 3.3): every Visit / Meeting with its Alarm when the time came, Done / معملتهاش / تعديل,
 * and the form under it. Booking or Done moves the lead to Visit / Meeting (14.5; the API decides, forward
 * only). «اتأجلت» (1.24): a reason, then whom the lead rules name (the TL) approves or rejects.
 */
export function Visits({ l, kind }: { l: LeadDetail; kind: Kind }) {
  const t = useTranslations("leads.visits");
  const { can, part } = useMe();
  const run = useAction();
  const refresh = useRefreshLead();
  const [editing, setEditing] = useState<VisitRow | null>(null);
  const [postponing, setPostponing] = useState<VisitRow | null>(null);
  // client 16/12 (Nancy): «حجز وتعديل الـ Showings» is a part of the drawer — booking, Done, postponing and its decision
  const edit = can("leads", "edit") && part("leads", "btnShowings");
  const mark = (v: VisitRow, outcome: "done" | "not_done") => void run(async () => {
    try { await api.post(`/leads/${l.id}/visits/${v.id}/outcome`, { outcome }); } finally { await refresh(l.id); }
  }, outcome === "done" ? t("doneToast", { kind: stageLabel(v.kind) }) : t("notDoneToast"));
  const decide = (v: VisitRow, approve: boolean) => void run(async () => {
    try { await api.post(`/leads/${l.id}/visits/${v.id}/postpone/decision`, { approve }); } finally { await refresh(l.id); }
  }, approve ? t("approvedToast") : t("rejectedToast"));
  const p = (v: VisitRow) => v.postpone?.status;
  return (
    <>
      {l.visits.length ? l.visits.map((v) => {
        const d = new Date(v.at);
        return (
          <div key={v.id} className={`visit ${v.outcome === "done" ? "done" : v.due ? "due" : ""}`}>
            <div className="v-date"><b>{d.toLocaleDateString("en-US", { timeZone: "Africa/Cairo", day: "numeric" })}</b><small>{d.toLocaleDateString(dateLocale(), { timeZone: "Africa/Cairo", month: "short" })}</small></div>
            <div className="v-main">
              <b>{stageLabel(v.kind)} · {d.toLocaleTimeString(dateLocale(), { timeZone: "Africa/Cairo", hour: "numeric", minute: "2-digit" })} · {v.units.map(unitName).join(t("sep")) || t("unitsTbd")}</b>
              {v.extra && <small>{t("extra", { extra: v.extra })}</small>}
              {v.postpone && <small>{t("postponeReason", { reason: v.postpone.reason })}</small>}
              {v.due && <small className="bad-t"><Icon name="bell" />{t("alarm", { kind: stageLabel(v.kind) })}</small>}
            </div>
            {v.outcome ? <>
                {v.outcome === "done" ? <Chip tone="ok">{t("done")}</Chip> : <Chip tone="bad">{t("notDone")}</Chip>}
                {edit && <button className="btn ghost sm" onClick={() => setEditing(v)}>{t("editUnits")}</button>}
              </>
              : p(v) === "approved" ? <Chip tone="info">{t("postponedApproved")}</Chip>
              : p(v) === "pending" ? <>
                <Chip tone="warn">{t("postponedPending")}</Chip>
                {v.postpone?.canDecide && edit && <><button className="btn sm" onClick={() => decide(v, true)}>{t("approve")}</button><button className="btn ghost sm" onClick={() => decide(v, false)}>{t("reject")}</button></>}
              </>
              : edit && <>
                <button className="btn sm" onClick={() => mark(v, "done")}>Done</button>
                <button className="btn ghost sm" onClick={() => mark(v, "not_done")}>{t("didntDo")}</button>
                {!p(v) && <button className="btn ghost sm" onClick={() => setPostponing(v)}>{t("postponed")}</button>}
                <button className="btn ghost sm" onClick={() => setEditing(v)}>{t("edit")}</button>
              </>}
          </div>
        );
      }) : <Empty text={t("empty")} icon="pin" />}
      {edit && <VisitForm key={editing?.id ?? `new-${kind}`} l={l} kind={kind} editing={editing} onDone={() => setEditing(null)} />}
      {postponing && <Modal title={t("postponeTitle", { kind: stageLabel(postponing.kind), name: l.name })} onClose={() => setPostponing(null)}>
        <form className="grid" onSubmit={onFormSubmit((f) => run(async () => {
          try { await api.post(`/leads/${l.id}/visits/${postponing.id}/postpone`, { reason: f.get("reason") }); setPostponing(null); } finally { await refresh(l.id); }
        }, t("sentToTl")))}>
          <Field label={t("reason")} req wide><textarea name="reason" required minLength={3} maxLength={300} placeholder={t("reasonPlaceholder")} /></Field>
          <p className="hint wide">{t("goesToTl")}</p>
          <div className="row end wide"><button type="button" className="btn ghost" onClick={() => setPostponing(null)}>{t("cancel")}</button><button className="btn">{t("sendRequest")}</button></div>
        </form>
      </Modal>}
    </>
  );
}

/** «Visit / Meeting جديدة» or «تعديل الميعاد»: the unit search filters the list; picked units always stay in it. */
function VisitForm({ l, kind, editing, onDone }: { l: LeadDetail; kind: Kind; editing: VisitRow | null; onDone: () => void }) {
  const run = useAction();
  const refresh = useRefreshLead();
  const t = useTranslations("leads.visits");
  const [k, setK] = useState<Kind>(editing?.kind ?? kind);
  // client 10/12: the day and the time as two fields (Safari's one date-time box was hard to set)
  const [day, setDay] = useState(editing ? localInput(editing.at).slice(0, 10) : "");
  const [time, setTime] = useState(editing ? localInput(editing.at).slice(11, 16) : "");
  const at = day && time ? `${day}T${time}` : "";
  const toggle = (u: VisitUnit) => setPicked((p) => (p.some((x) => x.id === u.id) ? p.filter((x) => x.id !== u.id) : [...p, u]));
  const [picked, setPicked] = useState<VisitUnit[]>(editing?.units ?? []);
  const [extra, setExtra] = useState(editing?.extra ?? "");
  const [q, setQ] = useState(""), [search, setSearch] = useState("");
  useEffect(() => { const id = setTimeout(() => setSearch(q.trim()), 300); return () => clearTimeout(id); }, [q]);
  const found = useQuery({ queryKey: ["visit-units", search], queryFn: () => api.get<VisitUnit[]>(`/leads/visit-units${search ? `?q=${encodeURIComponent(search)}` : ""}`) });
  const options = [...picked, ...(found.data ?? []).filter((u) => !picked.some((p) => p.id === u.id))];
  const save = () => void run(async () => {
    const body = { kind: k, at: fromCairoInput(at), unitIds: picked.map((u) => u.id), ...(extra.trim() ? { extra: extra.trim() } : {}) };
    try {
      if (editing) await api.put(`/leads/${l.id}/visits/${editing.id}`, body);
      else await api.post(`/leads/${l.id}/visits`, body);
      onDone(); setDay(""); setTime(""); setPicked([]); setExtra(""); setQ("");
    } finally { await refresh(l.id); }
  }, t("saved", { kind: stageLabel(k) }));
  return (
    <form className="card flat" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <div className="card-head"><h3><span className="ico"><Icon name="pin" /></span><span>{editing ? t("editTime") : t("newTitle")}<small>{t("newSub")}</small></span></h3></div>
      <div className="grid">
        {editing?.outcome && <p className="hint wide">{t("lockedAfterDone")}</p>}
        <Field label={t("kind")} req>
          <select disabled={!!editing?.outcome} value={k} onChange={(e) => setK(e.target.value as Kind)}>{(["Visit", "Meeting"] as const).map((x) => <option key={x} value={x}>{stageLabel(x)}</option>)}</select>
        </Field>
        <Field label={t("day")} req><DateInput required disabled={!!editing?.outcome} value={day} onChange={(e) => setDay(e.target.value)} /></Field>
        <Field label={t("time")} req>
          <TimePicker value={time} onChange={setTime} disabled={!!editing?.outcome} />
        </Field>
        <Field label={t("unitsFromInventory")} wide>
          <div className="search"><Icon name="search" /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("searchPlaceholder")} aria-label={t("searchLabel")} /></div>
          {/* client 10/12: several units, each ticked on its own line (no Ctrl/⌘-click); the picked ones as chips on top */}
          {picked.length > 0 && <div className="row unit-picked">
            {picked.map((u) => <button key={u.id} type="button" className="chip info" onClick={() => toggle(u)} aria-label={t("unpick", { code: unitName(u) })}>{unitName(u)} ✕</button>)}
          </div>}
          <div className="unit-pick" role="group" aria-label={t("units")}>
            {options.length ? options.map((u) => (
              <label key={u.id}>
                <input type="checkbox" checked={picked.some((p) => p.id === u.id)} onChange={() => toggle(u)} />
                <b className="spacer">{u.project || u.code}</b><small className="num">{t("sqm", { n: u.space })}</small>
              </label>
            )) : <small className="hint">{found.isLoading ? "…" : t("noUnits")}</small>}
          </div>
        </Field>
        <Field label={t("extraLabel")} wide><input value={extra} onChange={(e) => setExtra(e.target.value)} placeholder={t("extraPlaceholder")} maxLength={300} /></Field>
      </div>
      <div className="row end">
        {editing && <button type="button" className="btn ghost" onClick={onDone}>{t("cancel")}</button>}
        <button className="btn"><Icon name="pin" />{t("saveTime")}</button>
      </div>
    </form>
  );
}

/**
 * client 10/12 · the time as one field that opens a small panel: the hour (1–12), the minutes (every 5) and ص / م,
 * instead of a long list. `value` is «HH:MM» on the 24-hour Cairo clock, "" until an hour is picked.
 */
function TimePicker({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled?: boolean }) {
  const t = useTranslations("leads.visits");
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  const [h24, m] = value ? value.split(":").map(Number) as [number, number] : [null, 0];
  const pm = h24 === null ? true : h24 >= 12; // nothing picked yet: «م», most showings are in the afternoon
  const h12 = h24 === null ? null : h24 % 12 || 12;
  const set = (h: number, min: number, isPm: boolean) => onChange(`${String((h % 12) + (isPm ? 12 : 0)).padStart(2, "0")}:${String(min).padStart(2, "0")}`);
  return (
    <div className="tp" ref={box}>
      {/* the form's own «required» check, on the picked value */}
      <input className="tp-req" tabIndex={-1} aria-hidden required value={value} onChange={() => undefined} />
      <button type="button" className={`tp-field${value ? "" : " tp-empty"}`} disabled={disabled} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon name="clock" /><span className="num">{value ? clock(value, t("am"), t("pm")) : t("pickTime")}</span>
      </button>
      {open && <div className="tp-pop" role="dialog" aria-label={t("time")}>
        <div className="tp-col">
          <small>{t("hour")}</small>
          <div className="tp-grid h">{Array.from({ length: 12 }, (_, i) => i + 1).map((h) =>
            <button key={h} type="button" className={h === h12 ? "on" : ""} onClick={() => set(h, m, pm)}>{h}</button>)}</div>
        </div>
        <div className="tp-col">
          <small>{t("minute")}</small>
          <div className="tp-grid m">{Array.from({ length: 12 }, (_, i) => i * 5).map((x) =>
            <button key={x} type="button" disabled={h12 === null} className={h12 !== null && x === m ? "on" : ""} onClick={() => set(h12!, x, pm)}>{String(x).padStart(2, "0")}</button>)}</div>
        </div>
        <div className="tp-foot">
          <div className="tp-ampm">{([false, true] as const).map((p) =>
            <button key={String(p)} type="button" disabled={h12 === null} className={h12 !== null && p === pm ? "on" : ""} onClick={() => set(h12!, m, p)}>{p ? t("pm") : t("am")}</button>)}</div>
          <button type="button" className="btn sm" disabled={!value} onClick={() => setOpen(false)}>{t("timeDone")}</button>
        </div>
      </div>}
    </div>
  );
}

/** «HH:MM» (24h) read as «11:30 ص» / «11:30 AM». */
const clock = (hhmm: string, am: string, pm: string) => { const [h, m] = hhmm.split(":").map(Number) as [number, number]; return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? am : pm}`; };

/** The datetime-local value (Cairo wall clock) back as an instant: the browser's own zone must not move the visit. */
function fromCairoInput(local: string): string {
  const guess = new Date(`${local}:00Z`);
  const cairo = (d: Date) => new Date(new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
    .format(d).replace(/(\d+)-(\d+)-(\d+), (\d+):(\d+):(\d+)/, "$1-$2-$3T$4:$5:$6Z")).getTime();
  // the offset at that moment (two passes for the daylight-saving switch days)
  let t = guess.getTime() - (cairo(guess) - guess.getTime());
  t = guess.getTime() - (cairo(new Date(t)) - new Date(t).getTime());
  return new Date(t).toISOString();
}

/** An ISO time as the datetime-local input wants it, in Cairo time («2026-11-05T11:30»). */
function localInput(iso: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
