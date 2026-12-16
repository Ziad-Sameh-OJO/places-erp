"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import type { AdCountRow } from "@places/contracts";
import { localDate } from "@places/domain";
import { Card, DateInput, Icon, Table, useAction, useConfirm } from "@/components/ui";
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
  const ask = useConfirm();
  const { can, part } = useMe();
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
    // a typed channel that's already known (any case / spaces) keeps its known spelling, so «facebook» doesn't split Facebook's count
    const typed = String(f.get("channel") ?? "").trim().replace(/\s+/g, " ");
    const channel = options.find((c) => c.toLowerCase() === typed.toLowerCase()) ?? typed;
    const body = { day: String(f.get("day") ?? ""), channel, count: Number(f.get("count") ?? 0) };
    void done(async () => {
      await (editing ? api.patch(`/marketing/ad-counts/${editing.id}`, body) : api.post("/marketing/ad-counts", body));
      setEditing(null);
      form.reset(); // only once it's saved: a refused one keeps what was typed
    }, editing ? t("edited") : t("added"));
  };
  const rows = q.data ?? [];
  // client 2/12: pick a channel or type a new one (e.g. Hot Desk); the channels already used this month are offered too
  const options = [...new Set([...channels, ...rows.map((r) => r.channel), ...(editing ? [editing.channel] : [])])];
  // client 16/12 (Nancy): the counts are «كامبين جديدة وأرقام الإعلانات»; changing one may also come with «تعديل الكامبين»
  const adds = can("marketing", "create") && part("marketing", "btnCampaign");
  const changes = can("marketing", "edit") && part("marketing", "btnCampaign", "btnCampaignEdit");
  const removes = can("marketing", "delete") && part("marketing", "btnDelete");
  const writes = editing ? changes : adds;
  return (
    <Card title={t("title")} icon="megaphone" sub={t("sub")}>
      <div className="row">
        <label className="date-f"><span>{t("month")}</span><input type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></label>
        <span className="spacer" /><small className="hint">{t("total", { n: num(rows.reduce((s, r) => s + r.count, 0)) })}</small>
      </div>
      <Table head={[t("day"), t("channel"), t("count"), ""]} empty={t("empty")} rows={rows.map((r) => [
        day(r.day), r.channel, <b key="n" className="num">{num(r.count)}</b>,
        <span key="a" className="row end">
          {changes && <button className="btn ghost sm" onClick={() => setEditing(r)}>{t("edit")}</button>}
          {removes && <button className="btn ghost sm" aria-label={t("remove")} onClick={async () => (await ask({ verb: "delete" })) && done(() => api.del(`/marketing/ad-counts/${r.id}`), t("removed"))}><Icon name="x" /></button>}
        </span>,
      ])} />
      {writes && (
        <form className="row" onSubmit={save} key={editing?.id ?? "new"}>
          <DateInput name="day" required defaultValue={editing?.day ?? localDate(new Date())} aria-label={t("day")} />
          <input name="channel" list="ad-channels" required maxLength={80} defaultValue={editing?.channel ?? ""} placeholder={t("channelHint")} aria-label={t("channel")} style={{ maxWidth: 200 }} />
          <datalist id="ad-channels">{options.map((c) => <option key={c} value={c} />)}</datalist>
          <input name="count" type="number" min={0} max={100000} required defaultValue={editing?.count ?? ""} placeholder={t("count")} aria-label={t("count")} style={{ maxWidth: 110 }} />
          <button className="btn ghost sm"><Icon name={editing ? "check" : "plus"} />{editing ? t("save") : t("add")}</button>
          {editing && <button type="button" className="btn ghost sm" onClick={() => setEditing(null)}>{t("cancel")}</button>}
        </form>
      )}
    </Card>
  );
}
