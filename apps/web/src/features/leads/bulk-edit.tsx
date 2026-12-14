"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { activeValues, type LeadBatchResult, type LeadBulkFields, type TrashLeadView } from "@places/contracts";
import { PROPERTY_TYPES, channelTypesOf } from "@places/domain";
import { Empty, Field, Icon, Modal, MoneyInput, Note, Table, onFormSubmit, useAction, useConfirm, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { day } from "@/lib/format";
import { serverText } from "@/lib/server-text";
import { useLeadOptions, useSettings } from "./use-leads";

const TYPES = ["Rent", "Resale", "Primary", "Income"] as const;
const refreshLeads = (qc: ReturnType<typeof useQueryClient>) =>
  Promise.all([qc.invalidateQueries({ queryKey: ["leads"] }), qc.invalidateQueries({ queryKey: ["leads-summary"] }), qc.invalidateQueries({ queryKey: ["lead"] }), qc.invalidateQueries({ queryKey: ["leads-trash"] })]);

/**
 * Client 14/12 «Bulk Edit»: every field of the lead form for all the ticked leads at once. A field left empty keeps
 * each lead's own value; whatever is filled goes to all of them (each through the lead's own edit rules on the API).
 */
export function BulkEdit({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: (r: LeadBatchResult) => void }) {
  const t = useTranslations("leads.bulkEdit");
  const tf = useTranslations("leads.form");
  const settings = useSettings().data;
  const campaignsAll = useLeadOptions().data?.campaigns ?? [];
  // client 14/12: the Channel too; its type and campaign follow the channel picked (as the new-lead form)
  const [channel, setChannel] = useState("");
  const channelTypes = channelTypesOf(settings?.channelTypes ?? {}, channel);
  const campaigns = campaignsAll.filter((c) => c.channel === channel);
  const run = useAction();
  const ask = useConfirm();
  const toast = useToast();
  const qc = useQueryClient();
  const save = onFormSubmit(async (f) => {
    const get = (k: string) => String(f.get(k) ?? "").trim();
    const fields: LeadBulkFields = {
      ...(get("kind") ? { kind: get("kind") as "client" | "broker" } : {}),
      ...(get("company") ? { company: get("company") } : {}),
      ...(get("area") ? { area: get("area") } : {}),
      ...(get("type") ? { type: get("type") as (typeof TYPES)[number] } : {}),
      ...(get("propertyType") ? { propertyType: get("propertyType") as (typeof PROPERTY_TYPES)[number] } : {}),
      ...(get("space") ? { space: Number(get("space")) } : {}),
      ...(get("condition") ? { condition: get("condition") } : {}),
      ...(get("budget") ? { budget: get("budget") } : {}),
      ...(get("note") ? { note: get("note") } : {}),
      ...(get("channel") ? { channel: get("channel") } : {}),
      ...(get("channelType") ? { channelType: get("channelType") } : {}),
      ...(get("campaignId") ? { campaignId: get("campaignId") } : {}),
    };
    if (!Object.keys(fields).length) { toast(t("pickOne")); return; }
    if (!(await ask({ verb: "apply", text: t("confirm", { count: ids.length, fields: Object.keys(fields).length }) }))) return;
    await run(async () => {
      const r = await api.post<LeadBatchResult>("/leads/batch/edit", { ids, fields });
      await refreshLeads(qc);
      onDone(r);
    });
  });
  // «—» = leave it as each lead has it
  const keep = <option value="">{t("keep")}</option>;
  return (
    <Modal title={t("title", { count: ids.length })} onClose={onClose}>
      <Note>{t("note")}</Note>
      <form className="grid" onSubmit={save}>
        <Field label={tf("kind")}><select name="kind" defaultValue="">{keep}<option value="client">{tf("client")}</option><option value="broker">Broker</option></select></Field>
        <Field label={tf("company")}><input name="company" maxLength={160} placeholder={t("keep")} /></Field>
        <Field label="Area"><select name="area" defaultValue="">{keep}{activeValues(settings?.areas ?? []).map((a) => <option key={a} value={a}>{serverText(a)}</option>)}</select></Field>
        <Field label="Type"><select name="type" defaultValue="">{keep}{TYPES.map((x) => <option key={x}>{x}</option>)}</select></Field>
        <Field label={tf("propertyType")}><select name="propertyType" defaultValue="">{keep}{PROPERTY_TYPES.map((x) => <option key={x}>{x}</option>)}</select></Field>
        <Field label="Space"><input name="space" type="number" min="1" step="1" placeholder={t("keep")} /></Field>
        <Field label="Condition"><select name="condition" defaultValue="">{keep}{activeValues(settings?.finishings ?? []).map((c) => <option key={c} value={c}>{serverText(c)}</option>)}</select></Field>
        <Field label="Budget"><MoneyInput name="budget" placeholder={t("keep")} /></Field>
        <Field label="Channel"><select name="channel" value={channel} onChange={(e) => setChannel(e.target.value)}>{keep}{activeValues(settings?.channels ?? []).map((c) => <option key={c} value={c}>{serverText(c)}</option>)}</select></Field>
        {channelTypes.length > 0 && <Field label={tf("channelType")}><select name="channelType" defaultValue="" key={`t-${channel}`}><option value="">—</option>{channelTypes.map((x) => <option key={x} value={x}>{serverText(x)}</option>)}</select></Field>}
        <Field label="Campaign name"><select name="campaignId" defaultValue="" key={`c-${channel}`} disabled={!channel}>
          {channel ? <><option value="">—</option>{campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</> : <option value="">{tf("channelFirst")}</option>}
        </select></Field>
        <Field label="Note" wide><textarea name="note" maxLength={2000} placeholder={t("keep")} /></Field>
        <div className="row end wide">
          <button type="button" className="btn ghost" onClick={onClose}>{t("cancel")}</button>
          <button className="btn"><Icon name="check" />{t("save", { count: ids.length })}</button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * Client 14/12 · the Trash, a tab of the leads page beside «Tags»: the deleted leads, ticked one by one or all, and
 * «رجّعهم» puts them back where they were.
 */
export function LeadsTrash() {
  const t = useTranslations("leads.trash");
  const run = useAction();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["leads-trash"], queryFn: () => api.get<TrashLeadView[]>("/leads/trash") });
  const rows = q.data ?? [];
  const [picked, setPicked] = useState<string[]>([]);
  const all = rows.length > 0 && picked.length === rows.length;
  const flip = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const restore = (ids: string[]) => void run(async () => {
    const r = await api.post<LeadBatchResult>("/leads/trash/restore", { ids });
    await refreshLeads(qc);
    setPicked([]);
    const done = t("restored", { count: r.done });
    toast(r.failed.length ? t("someFailed", { what: done, failed: r.failed.length, error: serverText(r.failed[0]!.error) }) : done, r.failed.length ? "bad" : undefined);
  });
  return (
    <section className="card">
      <Note>{t("note")}</Note>
      {rows.length ? <>
        <div className="row">
          <label className="tog"><input type="checkbox" checked={all} onChange={(e) => setPicked(e.target.checked ? rows.map((r) => r.id) : [])} /><span>{t("all")}</span></label>
          <span className="spacer" />
          <button className="btn" disabled={!picked.length} onClick={() => restore(picked)}><Icon name="undo" />{t("restore", { count: picked.length })}</button>
        </div>
        <Table head={["", t("lead"), "Stage", "Area", t("sales"), t("deleted"), ""]} rows={rows.map((r) => [
          <input key="c" type="checkbox" aria-label={r.name} checked={picked.includes(r.id)} onChange={() => flip(r.id)} />,
          <span key="n"><b>{r.name}</b><span className="sub mono">{r.code}</span></span>,
          serverText(r.stage), serverText(r.area), r.assignedTo ?? "—", day(r.deletedAt),
          <button key="b" type="button" className="btn ghost sm" onClick={() => restore([r.id])}><Icon name="undo" />{t("restoreOne")}</button>,
        ])} />
      </> : q.isLoading ? null : <Empty text={t("empty")} />}
    </section>
  );
}
