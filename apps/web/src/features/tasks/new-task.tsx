"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import type { TaskKpiEffect, TaskOptions } from "@places/contracts";
import { IN_TEAM_KIND, taskKind, unitName } from "@places/domain";
import { DateInput, Field, Icon, Modal, onFormSubmit, useAction, useToast } from "@/components/ui";
import { serverText } from "@/lib/server-text";
import { useFields } from "@/lib/me";
import { useTaskActions, useTaskUnits } from "./use-tasks";

/** The demo's titles of the form, per kind (tasks.js `taskNew`): their words in tasks.newTask.titles. */
const TITLED = ["photo", "retouch", "toResale", "marketing", "inTeam"] as const;
const titled = (k: string): k is (typeof TITLED)[number] => (TITLED as readonly string[]).includes(k);
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });

/** Give a task (M-04 2.1 step 4): the unit (its data reaches the assignee), or the marketing task's type; who; the day. */
export function NewTask({ kind, options, unit, onClose }: {
  kind: string; options: TaskOptions | undefined; onClose: () => void;
  /** given from the unit's drawer (2.30): the unit is picked already, as the demo's `taskNew` with `data-code` */
  unit?: { id: string; code: string; project: string };
}) {
  const t = useTranslations("tasks.newTask");
  const run = useAction();
  const toast = useToast();
  const { create } = useTaskActions();
  const [q, setQ] = useState("");
  const inTeam = kind === IN_TEAM_KIND;
  const withUnit = taskKind(kind)?.withUnit ?? false;
  const units = useTaskUnits(q, withUnit || inTeam).data ?? [];
  // 14.15: an in-team task goes to a person of the chosen department
  const [dept, setDept] = useState(options?.departments[0]?.name ?? "");
  const assignees = inTeam ? options?.departments.find((d) => d.name === dept)?.people ?? [] : options?.kinds.find((k) => k.key === kind)?.assignees ?? [];
  const fields = useFields("tasks");
  const kpiNote = useKpiNote();
  return (
    <Modal title={titled(kind) ? t(`titles.${kind}`) : t("titles.default")} onClose={onClose}>
      <form className="grid" onSubmit={onFormSubmit((f) => run(async () => {
        const text = (k: string) => String(f.get(k) ?? "").trim();
        const r = await create({
          kind, toUserId: text("toUserId"), dueOn: text("dueOn"), ...(text("dueTime") ? { dueTime: text("dueTime") } : {}),
          ...(withUnit ? { unitId: text("unitId") } : { title: text("title") }),
          ...(inTeam ? { department: dept, ...(text("unitId") ? { unitId: text("unitId") } : {}) } : {}),
          ...(text("note") ? { note: text("note") } : {}),
          countsInKpi: text("countsInKpi") === "yes",
        });
        onClose();
        // M-04 2.1 step 4 «وحدة في اليوم»: the demo warns on a second photo task for the day but still sends it
        const done = (kind === "photo" ? t("sentPhoto") : t("sent")) + kpiNote(r.kpi, assignees.find((a) => a.id === text("toUserId"))?.name ?? "");
        toast(r.warning ? `${serverText(r.warning)} · ${done}` : done);
      }))}>
        {inTeam ? (
          <>
            <Field label={t("department")} req>
              <select value={dept} onChange={(e) => setDept(e.target.value)} required>
                {options?.departments.map((d) => <option key={d.name} value={d.name}>{d.name}</option>)}
              </select>
            </Field>
            <Field label={t("task")} req wide><input name="title" maxLength={120} required placeholder={t("inTeamTask")} /></Field>
            <Field label={t("unitOptional")} wide>
              <input type="search" placeholder={t("searchUnit")} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t("searchUnitLabel")} />
              <select name="unitId" aria-label={t("unitOptional")} defaultValue="">
                <option value="">{t("noUnit")}</option>
                {units.map((u) => <option key={u.id} value={u.id}>{unitName(u)}</option>)}
              </select>
            </Field>
          </>
        ) : withUnit ? (
          <Field label={t("unit")} req wide>
            <input type="search" placeholder={t("searchUnit")} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t("searchUnitLabel")} />
            <select name="unitId" required aria-label={t("unit")} defaultValue={unit?.id}>
              {(unit ? [unit, ...units.filter((u) => u.id !== unit.id)] : units).map((u) => <option key={u.id} value={u.id}>{unitName(u)}</option>)}
            </select>
          </Field>
        ) : (
          <Field label={t("task")} req wide>
            <select name="title" required>{options?.marketingTypes.map((t) => <option key={t} value={t}>{t}</option>)}</select>
          </Field>
        )}
        <Field label={t("assignee")} req>
          <select name="toUserId" required key={dept}>{assignees.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
        </Field>
        <Field label={t("due")} req><DateInput name="dueOn" defaultValue={today()} min={today()} required /></Field>
        {/* client 14/12: the hour the photographer should be there (Rahma sees today's shoots on her home page) */}
        <Field label={kind === "photo" ? t("shootTime") : t("dueTime")}><input name="dueTime" type="time" step={900} /></Field>
        {/* M-09: a note the person may not set starts empty (the API too), so a new task has no input for it */}
        {/* 4.16 (demo `taskNew`): with a unit, the notes are all that goes with its code, so they're required */}
        {fields.edits("note") && <Field label={withUnit ? t("unitNotes") : t("notes")} req={withUnit} wide>
          <textarea name="note" maxLength={1000} required={withUnit} placeholder={kind === "photo" ? t("photoNote") : withUnit ? t("unitNote") : ""} />
        </Field>}
        <KpiField />
        <div className="row end wide"><button className="btn"><Icon name="send" />{t("send")}</button></div>
      </form>
    </Modal>
  );
}

/** 4.15 «تتحسب في الـ KPIs؟» in every task form (demo tasks.js `taskKpiField`): «لأ · Skip» by default. */
export function KpiField() {
  const t = useTranslations("tasks.newTask");
  return (
    <Field label={t("kpi")}>
      <select name="countsInKpi" defaultValue="skip">
        <option value="skip">{t("kpiSkip")}</option>
        <option value="yes">{t("kpiYes")}</option>
      </select>
    </Field>
  );
}

/** 4.15: what «أيوه» did to the assignee's card, after the «sent» toast (demo `taskKpiApply`). */
export function useKpiNote() {
  const t = useTranslations("tasks.newTask");
  return (effect: TaskKpiEffect, name: string) =>
    effect === "card" ? ` · ${t("kpiCard", { name })}` : effect === "item" ? ` · ${t("kpiItem", { name })}` : effect === "counted" ? ` · ${t("kpiCounted")}` : "";
}
