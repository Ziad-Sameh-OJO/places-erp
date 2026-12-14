"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { HolidayView } from "@places/contracts";
import { DateInput, Chip, Icon, Table, onFormSubmit, useAction, useConfirm } from "@/components/ui";
import { api } from "@/lib/api";
import { useTranslations } from "next-intl";
import { dateLocale, num } from "@/lib/format";

const fmt = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(dateLocale(), { weekday: "short", day: "numeric", month: "long" });
const cairoToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
const DAY = 86_400_000;
const daysOf = (h: { from: string; to: string }) => (Date.parse(h.to) - Date.parse(h.from)) / DAY + 1;
/** client 14/12: a holiday is written as its first day and how many days — «لحد» follows */
const lastDay = (from: string, days: number) => new Date(Date.parse(`${from}T00:00:00Z`) + (Math.max(1, days) - 1) * DAY).toISOString().slice(0, 10);

/**
 * The demo's U.holidays: the official holidays as ranges «من … لحد …» (1.29: an Eid is several days), shared by the
 * settings page (M-13, `/settings/holidays`) and the lead rules' SLA tab (`/leads/rules/holidays`, upcoming only).
 * «لحد» left empty = one day.
 */
export function Holidays({ path, editable, upcoming = false }: { path: string; editable: boolean; upcoming?: boolean }) {
  const t = useTranslations("ui.holidays");
  const qc = useQueryClient();
  const run = useAction();
  const ask = useConfirm();
  const q = useQuery({ queryKey: ["holidays"], queryFn: () => api.get<HolidayView[]>(path) });
  const today = cairoToday();
  const rows = (q.data ?? []).filter((h) => !upcoming || h.to >= today);
  const [editing, setEditing] = useState<string | null>(null);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ["holidays"] }), qc.invalidateQueries({ queryKey: ["leads-summary"] })]);
  const read = (d: FormData) => {
    const from = String(d.get("from") ?? "");
    return { from, to: lastDay(from, Number(d.get("days") || 1)), label: String(d.get("label") ?? "").trim() };
  };
  const add = (d: FormData, form: HTMLFormElement) => {
    void run(async () => { await api.post(path, read(d)); form.reset(); await refresh(); }, t("added"));
  };
  const save = (id: string, d: FormData) => {
    void run(async () => { await api.put(`${path}/${id}`, read(d)); setEditing(null); await refresh(); }, t("saved"));
  };
  // client 14/12: the notices sent before it (HR — a week and a day before)
  const alarm = (h: HolidayView) => h.alarm?.day ? <Chip key="a" tone="ok">{t("alarmDay")}</Chip>
    : h.alarm?.week ? <Chip key="a" tone="info">{t("alarmWeek")}</Chip>
    : h.to < today ? <span key="a" className="hint">—</span> : <span key="a" className="hint">{t("alarmPending")}</span>;
  return (
    <>
      <Table head={[t("holiday"), t("from"), t("to"), t("days"), t("alarm"), ""]} empty={upcoming ? t("emptyUpcoming") : t("emptyAll")} rows={rows.map((h) => editing === h.id ? [
        <form key="e" id={`hol-${h.id}`} onSubmit={onFormSubmit((d) => save(h.id, d))}><input name="label" defaultValue={h.label} aria-label={t("name")} required minLength={2} maxLength={80} /></form>,
        <DateInput key="f" name="from" form={`hol-${h.id}`} defaultValue={h.from} required aria-label={t("from")} />,
        <span key="t" className="hint">{t("toAuto")}</span>,
        <input key="n" name="days" form={`hol-${h.id}`} type="number" min={1} max={30} defaultValue={daysOf(h)} aria-label={t("days")} className="num holiday-days" />,
        alarm(h),
        <span key="x" className="row">
          <button className="btn sm" form={`hol-${h.id}`}>{t("save")}</button>
          <button type="button" className="btn ghost sm" onClick={() => setEditing(null)}>{t("cancel")}</button>
        </span>,
      ] : [
        <span key="l"><b>{h.label}</b>{h.from <= today && today <= h.to && <> <Chip tone="warn">{t("today")}</Chip></>}</span>,
        fmt(h.from), fmt(h.to),
        <span key="n" className="num">{num(daysOf(h))}</span>,
        alarm(h),
        editable ? <span key="x" className="row">
          <button className="btn ghost sm" aria-label={t("edit", { label: h.label })} onClick={() => setEditing(h.id)}>✎</button>
          <button className="btn ghost sm" aria-label={t("remove", { label: h.label })} onClick={async () => (await ask({ verb: "delete", what: h.label })) && void run(async () => { await api.del(`${path}/${h.id}`); await refresh(); }, t("removed"))}><Icon name="x" /></button>
        </span> : "",
      ])} />
      {editable && (
        <form className="row" onSubmit={(e) => { const form = e.currentTarget; onFormSubmit((d) => add(d, form))(e); }}>
          <input name="label" placeholder={t("namePlaceholder")} aria-label={t("name")} required minLength={2} maxLength={80} />
          <label className="field inline"><span>{t("from")}</span><DateInput name="from" required /></label>
          <label className="field inline"><span>{t("days")}</span><input name="days" type="number" min={1} max={30} defaultValue={1} className="num holiday-days" /></label>
          <button className="btn ghost"><Icon name="plus" />{t("add")}</button>
        </form>
      )}
    </>
  );
}
