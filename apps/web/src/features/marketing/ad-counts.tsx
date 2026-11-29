"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import type { AdCountRow } from "@places/contracts";
import { localDate } from "@places/domain";
import { Card, DateInput, Icon, Table, useAction } from "@/components/ui";
import { api } from "@/lib/api";
import { day, num } from "@/lib/format";
import { useMe } from "@/lib/me";
import { useChannels } from "./use-campaigns";

/**
 * client 29/11 · «عدد الإعلانات» per channel: marketing types how many ads ran on a channel on a day (a week's or a
 * month's total on its first day); the owners' dashboard adds them up for the period it shows.
 */
export function AdCounts() {
  const t = useTranslations("marketing.dashboard.ads");
  const { can } = useMe();
  const run = useAction();
  const qc = useQueryClient();
  const channels = useChannels().data ?? [];
  const [month, setMonth] = useState(() => localDate(new Date()).slice(0, 7));
  const [editing, setEditing] = useState<AdCountRow | null>(null);
  const key = ["marketing-ad-counts", month];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<AdCountRow[]>(`/marketing/ad-counts?month=${month}`), enabled: /^\d{4}-\d{2}$/.test(month) });
  const done = (fn: () => Promise<unknown>, ok: string) => run(async () => { await fn(); await qc.invalidateQueries({ queryKey: key }); }, ok);
  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget, f = new FormData(form);
    const body = { day: String(f.get("day") ?? ""), channel: String(f.get("channel") ?? ""), count: Number(f.get("count") ?? 0) };
    void done(async () => {
      await (editing ? api.patch(`/marketing/ad-counts/${editing.id}`, body) : api.post("/marketing/ad-counts", body));
      setEditing(null);
      form.reset(); // only once it's saved: a refused one keeps what was typed
    }, editing ? t("edited") : t("added"));
  };
  const rows = q.data ?? [];
  const writes = can("marketing", editing ? "edit" : "create");
  return (
    <Card title={t("title")} icon="megaphone" sub={t("sub")}>
      <div className="row">
        <label className="date-f"><span>{t("month")}</span><input type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></label>
        <span className="spacer" /><small className="hint">{t("total", { n: num(rows.reduce((s, r) => s + r.count, 0)) })}</small>
      </div>
      <Table head={[t("day"), t("channel"), t("count"), ""]} empty={t("empty")} rows={rows.map((r) => [
        day(r.day), r.channel, <b key="n" className="num">{num(r.count)}</b>,
        <span key="a" className="row end">
          {can("marketing", "edit") && <button className="btn ghost sm" onClick={() => setEditing(r)}>{t("edit")}</button>}
          {can("marketing", "delete") && <button className="btn ghost sm" aria-label={t("remove")} onClick={() => done(() => api.del(`/marketing/ad-counts/${r.id}`), t("removed"))}><Icon name="x" /></button>}
        </span>,
      ])} />
      {writes && (
        <form className="row" onSubmit={save} key={editing?.id ?? "new"}>
          <DateInput name="day" required defaultValue={editing?.day ?? localDate(new Date())} aria-label={t("day")} />
          <select name="channel" required defaultValue={editing?.channel ?? ""} aria-label={t("channel")}>
            <option value="" disabled>{t("channel")}</option>
            {(editing && !channels.includes(editing.channel) ? [editing.channel, ...channels] : channels).map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <input name="count" type="number" min={0} max={100000} required defaultValue={editing?.count ?? ""} placeholder={t("count")} aria-label={t("count")} style={{ maxWidth: 110 }} />
          <button className="btn ghost sm"><Icon name={editing ? "check" : "plus"} />{editing ? t("save") : t("add")}</button>
          {editing && <button type="button" className="btn ghost sm" onClick={() => setEditing(null)}>{t("cancel")}</button>}
        </form>
      )}
    </Card>
  );
}
