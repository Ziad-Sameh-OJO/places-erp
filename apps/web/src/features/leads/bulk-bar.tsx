"use client";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { DraftKind, LeadBatchResult } from "@places/contracts";
import { PICKABLE_STAGES, needsCancelReason } from "@places/domain";
import { Icon, useAction, useToast, useConfirm } from "@/components/ui";
import { api } from "@/lib/api";
import { useMe } from "@/lib/me";
import { serverText } from "@/lib/server-text";
import { useLeadOptions } from "./use-leads";
import { BulkEdit } from "./bulk-edit";

/** Visit / Meeting need a time and units (1.9): from the lead's drawer, not in bulk (demo leaves Visit out). */
// the stages picked by hand (client, 11 Nov); Cancellation needs a reason for each lead (22 Nov): from the lead itself
const STAGES = PICKABLE_STAGES.filter((s) => s !== "Visit" && s !== "Meeting" && !needsCancelReason(s));

/**
 * The demo's bulk bar (shell.js renderBulk): «n ليد متحدد · حوّل لسيلز… · غيّر المرحلة… · طبّق · أرشفة · إلغاء التحديد».
 * Each lead goes through the API's single-lead rules (scope, hand assignment uses up a turn, audit); the toast says
 * how many went through and why any didn't.
 */
export function BulkBar({ ids, onDone }: { ids: string[]; onDone: () => void }) {
  const t = useTranslations("leads.bulkBar");
  const td = useTranslations("leads.drawer");
  const { can, part } = useMe();
  // client 16/12 (Nancy): «توزيع وتعديل جماعي» and «أرشفة جماعية» are parts of their own (the API checks the same)
  const assign = part("leads", "btnBulkAssign"), archiving = part("leads", "btnBulkArchive");
  const run = useAction();
  const ask = useConfirm();
  const toast = useToast();
  const qc = useQueryClient();
  const people = useLeadOptions().data?.assignable ?? [];
  const [to, setTo] = useState("");
  const [stage, setStage] = useState("");
  const [editing, setEditing] = useState(false);
  // the toasts move up while the bar is on screen (app.css .has-bulk)
  useEffect(() => { document.body.classList.add("has-bulk"); return () => document.body.classList.remove("has-bulk"); }, []);
  const after = async (r: LeadBatchResult, what: "applied" | "archived" | "edited" | "deleted", tab = "") => {
    await Promise.all([qc.invalidateQueries({ queryKey: ["leads"] }), qc.invalidateQueries({ queryKey: ["leads-summary"] }), qc.invalidateQueries({ queryKey: ["lead"] })]);
    onDone();
    const done = t(what, { count: r.done, tab });
    toast(r.failed.length ? t("someFailed", { what: done, failed: r.failed.length, error: serverText(r.failed[0]!.error) }) : done, r.failed.length ? "bad" : undefined);
  };
  const apply = async () => {
    if (!to && !stage) { toast(t("pickOne")); return; }
    if (!(await ask({ verb: "apply", text: t("confirmApply", { count: ids.length }) }))) return;
    void run(async () => after(await api.post<LeadBatchResult>("/leads/batch", { ids, ...(to ? { to } : {}), ...(stage ? { stage } : {}) }), "applied"));
  };
  // «أرشفة» moves them to a Draft tab, like the drawer's (client 2/12): Draft Admin or Taken back, then «متأكد؟»
  const archive = async (k: DraftKind) => {
    const tab = td(`archiveTo.${k}`);
    if (!(await ask({ verb: "archive", text: t("confirmArchive", { count: ids.length, tab }) }))) return;
    void run(async () => after(await api.post<LeadBatchResult>("/leads/batch/archive", { ids, to: k }), "archived", tab));
  };
  // client 14/12 «امسح»: to the Trash (back from there in one click), after «متأكد؟»
  const remove = async () => {
    if (!(await ask({ verb: "delete", text: t("confirmDelete", { count: ids.length }) }))) return;
    void run(async () => after(await api.post<LeadBatchResult>("/leads/batch/delete", { ids }), "deleted"));
  };
  // on <body>, like the Modal: the page's entrance animation makes a fixed bar inside it scroll with the page
  return createPortal(
    <div className="bulk" role="toolbar" aria-label={t("label")}>
      <b className="num">{ids.length}</b><span>{t("selected")}</span>
      {assign && people.length > 0 && ( // whoever may move leads (14.7: the Team Leader too, to his team); the API checks again
        <select value={to} onChange={(e) => setTo(e.target.value)} aria-label={t("moveTo")}>
          <option value="">{t("moveToSales")}</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      )}
      {assign && can("leads", "edit") && (
        <select value={stage} onChange={(e) => setStage(e.target.value)} aria-label={t("changeStage")}>
          <option value="">{t("changeStageAll")}</option>{STAGES.map((s) => <option key={s} value={s}>{serverText(s)}</option>)}
        </select>
      )}
      {assign && <button className="btn sm" onClick={apply}><Icon name="check" />{t("apply")}</button>}
      {assign && can("leads", "edit") && <button className="btn ghost sm" onClick={() => setEditing(true)}><Icon name="layers" />{t("bulkEdit")}</button>}
      {archiving && can("leads", "delete") && (
        <select value="" onChange={(e) => e.target.value && void archive(e.target.value as DraftKind)} aria-label={t("archive")}>
          <option value="">{t("archive")}</option>{(["admin", "draft"] as const).map((k) => <option key={k} value={k}>{td(`archiveTo.${k}`)}</option>)}
        </select>
      )}
      {archiving && can("leads", "delete") && <button className="btn danger sm" onClick={remove}><Icon name="x" />{t("delete")}</button>}
      <button className="btn ghost sm" onClick={onDone}>{t("clear")}</button>
      {editing && <BulkEdit ids={ids} onClose={() => setEditing(false)} onDone={(r) => { setEditing(false); void after(r, "edited"); }} />}
    </div>,
    document.body,
  );
}
