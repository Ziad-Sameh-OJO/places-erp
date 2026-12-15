"use client";
import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { DealDetail, DealForm as DealFormData } from "@places/contracts";
import { DEAL_TYPES, unitName } from "@places/domain";
import { Field, Icon, Modal, onFormSubmit, useAction, MoneyInput } from "@/components/ui";
import { api } from "@/lib/api";
import { useFields, useMe } from "@/lib/me";
import { useDealForm, useDealUnits, useRefreshDeals } from "./use-deals";

/** The company always shows next to the lead's name (demo meeting, 4 Nov). */
const withCo = (l: { name: string; company: string | null }, noCompany: string) => `${l.name} · ${l.company ?? noCompany}`;

/**
 * «سجّل صفقة» (demo deals.js `dealNew`): the company and source come from the lead, the location and Seller from the unit.
 * `leadId`: opened from a lead's drawer («سجّل الصفقة», or the stage set to Done Deal) — that lead is picked.
 */
export function DealForm({ onClose, onSaved, leadId }: { onClose: () => void; onSaved: (id: string) => void; leadId?: string }) {
  const t = useTranslations("deals.form");
  const form = useDealForm().data;
  const picked = form?.leads.find((l) => l.id === leadId);
  const units = useDealUnits().data ?? [];
  const run = useAction();
  const refresh = useRefreshDeals();
  const [unitId, setUnitId] = useState("");
  const [outside, setOutside] = useState(false); // Nancy 14/12 «مش في الانفنتوري شيت»: the unit is written here and added to the inventory
  const [withMe, setWithMe] = useState<string[]>([]); // «حد معاك في الديل Buyer؟»: picked one by one, not a ⌘-click list
  const { me } = useMe();
  // M-01 / M-02: a salesperson can still close a deal on their own lead that was pulled to the Draft (demo dealNew)
  const held = form?.leads.filter((l) => !l.draft) ?? [];
  const drafted = form?.leads.filter((l) => l.draft) ?? [];
  const mine = drafted.every((l) => !l.draft?.from);
  const unit = outside ? undefined : units.find((u) => u.id === unitId) ?? units[0];
  // M-09 field permissions: a hidden field has no input, a read-only one is locked; the API sets both itself
  const fields = useFields("deals");
  const only = (key: string, node: ReactNode): ReactNode =>
    !fields.shows(key) ? null : fields.edits(key) ? node : <fieldset key={key} className="field-lock" disabled>{node}</fieldset>;
  const leadOption = (l: DealFormData["leads"][number]) => (
    <option key={l.id} value={l.id}>{withCo(l, t("noCompany"))} · {l.code}{l.draft?.from ? t("wasWith", { name: l.draft.from }) : ""}</option>
  );
  const typeField = (
    <Field key="type" label={t("type")} req>
      <select key={unit?.id ?? "nu"} name="type" defaultValue={unit?.type}>{DEAL_TYPES.map((x) => <option key={x} value={x}>{x}</option>)}</select>
    </Field>
  );
  const save = onFormSubmit((d) => run(async () => {
    const text = (k: string) => String(d.get(k) ?? "").trim() || undefined;
    const space = Number(d.get("space") ?? (unit?.space || 1));
    const where = outside
      ? { newUnit: { project: text("nuProject"), space, area: text("nuArea"), condition: text("nuCondition"), floor: text("nuFloor"), ownerName: text("nuOwner"), ownerPhone: text("nuPhone"), comment: text("nuComment") } }
      : { unitId: d.get("unitId") };
    const r = await api.post<DealDetail>("/deals", {
      leadId: d.get("leadId"), ...where, space, type: d.get("type") ?? unit?.type ?? "Rent",
      commissionOwner: String(d.get("commissionOwner") || "0"), commissionClient: String(d.get("commissionClient") || "0"), withMe,
    });
    await refresh();
    onSaved(r.id);
  }, t("saved")));
  return (
    <Modal title={picked ? t("titleFor", { lead: withCo(picked, t("noCompany")) }) : t("title")} onClose={onClose}>
      <form className="grid" onSubmit={save}>
        {/* client 14/12: opened from a lead (its Done Deal) — that lead is the client, not a list to pick from */}
        {leadId ? <Field label={t("client")} req wide>
          <input type="hidden" name="leadId" value={leadId} />
          <div className="deal-client">{picked ? <><b>{withCo(picked, t("noCompany"))}</b><span className="hint">{picked.code}</span></> : <span className="hint">{form ? t("noLeads") : t("loading")}</span>}</div>
        </Field> : <Field label={t("client")} req wide>
          <select key={form ? "ready" : "loading"} name="leadId" required defaultValue="">
            <option value="" disabled>{form ? (form.leads.length ? t("pick") : t("noLeads")) : t("loading")}</option>
            {drafted.length ? (
              <>
                <optgroup label={mine ? t("yourLeads") : t("leads")}>{held.map(leadOption)}</optgroup>
                <optgroup label={t("fromDraft")}>{drafted.map(leadOption)}</optgroup>
              </>
            ) : held.map(leadOption)}
          </select>
        </Field>}
        {!outside && <Field label={t("unit")} req wide>
          <select name="unitId" required value={unit?.id ?? ""} onChange={(e) => setUnitId(e.target.value)}>
            {!units.length && <option value="" disabled>{t("noUnits")}</option>}
            {units.map((u) => <option key={u.id} value={u.id}>{unitName(u)}</option>)}
          </select>
          {unit?.agent && <small className="hint">{t("seller", { name: unit.agent.name })}</small>}
        </Field>}
        <label className="tog wide"><input type="checkbox" checked={outside} onChange={(e) => setOutside(e.target.checked)} /><span>{t("outside")}</span></label>
        {outside && <>
          <Field label={t("nu.project")} req wide><input name="nuProject" required minLength={2} maxLength={120} placeholder={t("nu.projectHint")} /></Field>
          <details className="wide deal-nu-more">
            <summary>{t("nu.more")}</summary>
            <div className="grid">
              <Field label={t("nu.area")}><input name="nuArea" maxLength={80} /></Field>
              <Field label={t("nu.condition")}><input name="nuCondition" maxLength={80} /></Field>
              <Field label={t("nu.floor")}><input name="nuFloor" maxLength={40} /></Field>
              <Field label={t("nu.owner")}><input name="nuOwner" maxLength={120} /></Field>
              <Field label={t("nu.phone")}><input name="nuPhone" maxLength={20} dir="ltr" inputMode="tel" /></Field>
              <Field label={t("nu.comment")} wide><textarea name="nuComment" maxLength={1000} /></Field>
            </div>
          </details>
          <small className="hint wide">{t("nu.hint")}</small>
        </>}
        {/* a unit written here: its space is the one closed, so it is typed even where the field is locked */}
        {outside ? <Field label={t("nu.space")} req><input key="nu" name="space" type="number" min="1" required /></Field> : only("space", <Field label={t("space")} req><input key={unit?.id} name="space" type="number" min="1" required defaultValue={unit?.space || undefined} /></Field>)}
        {outside ? typeField : only("type", typeField)}
        {/* the expected commission has no other source: «read only» locks it after registering, not here (the API agrees) */}
        {fields.shows("commissionOwner") && <Field label={t("commOwner")}><MoneyInput name="commissionOwner" defaultValue="0" /></Field>}
        {fields.shows("commissionClient") && <Field label={t("commClient")}><MoneyInput name="commissionClient" defaultValue="0" /></Field>}
        <Field label={t("withMe")} wide>
          <div className="tag-picker">
            <select value="" onChange={(e) => e.target.value && setWithMe([...withMe, e.target.value])} aria-label={t("withMe")}>
              <option value="">{t("withMePick")}</option>
              {form?.salespeople.filter((s) => s.id !== me?.employeeId && !withMe.includes(s.id)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            {withMe.length > 0 && (
              <div className="row wrap">
                {withMe.map((id) => {
                  const name = form?.salespeople.find((s) => s.id === id)?.name ?? "";
                  return <span key={id} className="chip acc tag-chip">{name}<button type="button" onClick={() => setWithMe(withMe.filter((x) => x !== id))} aria-label={t("withMeRemove", { name })}><Icon name="x" /></button></span>;
                })}
              </div>
            )}
          </div>
        </Field>
        <div className="row end wide">
          <span className="hint spacer">{t("hint")}</span>
          <button className="btn">{t("submit")}</button>
        </div>
      </form>
    </Modal>
  );
}
