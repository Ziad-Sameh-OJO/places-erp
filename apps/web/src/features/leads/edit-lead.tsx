"use client";
import { type ReactNode, useState } from "react";
import { useTranslations } from "next-intl";
import { activeValues, type LeadDetail } from "@places/contracts";
import { PROPERTY_TYPES } from "@places/domain";
import { Field, Modal, onFormSubmit, useAction, MoneyInput } from "@/components/ui";
import { api } from "@/lib/api";
import { useSettings } from "./use-leads";
import { useRefreshLead } from "./use-lead";
import { serverText } from "@/lib/server-text";
import { useFields } from "@/lib/me";
import { leadNeedsPhone, sameName } from "@places/domain";
import { CloseCompanies } from "./company-names";

const TYPES = ["Rent", "Resale", "Primary", "Income"] as const; // as the new-lead form (requirements M-01)
/** «رقم في كل سطر» (or commas), digits only, as the API normalises them. */
// client 17/12: a mobile goes as typed (any length or symbol); one per line (or a comma between)
const phonesOf = (text: string) => text.split(/[\n,]/).map((p) => p.trim()).filter(Boolean);

/**
 * Demo «تعديل · <name>» (leads.js leadEdit): the lead's details. A mobile another lead has is refused by the API with
 * that lead's code (M-01 Q7); the change is audited old → new.
 */
export function EditLead({ l, onClose }: { l: LeadDetail; onClose: () => void }) {
  const t = useTranslations("leads.form");
  const run = useAction();
  const refresh = useRefreshLead();
  const settings = useSettings().data;
  // M-09: a hidden field isn't in the form, a read-only one is locked; neither is sent (the API keeps what the lead has)
  const fields = useFields("leads");
  const [company, setCompany] = useState(l.company ?? "");
  const [wa, setWa] = useState(l.whatsappUsername ?? ""); // client 10/12
  // client 17/12: whose the mobiles are on a broker's lead; the budget as the total or per m²
  const [leadKind, setLeadKind] = useState<string>(l.kind);
  const [phoneOwner, setPhoneOwner] = useState<"broker" | "client">(l.phoneOwner ?? "broker");
  const [budgetUnit, setBudgetUnit] = useState<"total" | "sqm">(l.budgetUnit ?? "total");
  const only = (key: string, node: ReactNode) => (!fields.shows(key) ? null : fields.edits(key) ? node : <fieldset key={key} className="field-lock" disabled>{node}</fieldset>);
  // a value the settings no longer list (renamed, switched off) still shows, so saving doesn't change it by itself
  const withCurrent = (list: string[], v: string | null) => (v && !list.includes(v) ? [v, ...list] : list);
  const save = onFormSubmit((f) => run(async () => {
    const text = (k: string) => String(f.get(k) ?? "").trim();
    await api.put(`/leads/${l.id}`, {
      kind: text("kind") === "broker" ? "broker" : "client", name: text("name"),
      ...(fields.edits("phones") ? { phones: phonesOf(text("phones")) } : {}), ...(fields.edits("area") ? { area: text("area") } : {}), ...(fields.edits("type") ? { type: text("type") } : {}),
      ...(fields.edits("propertyType") && text("propertyType") ? { propertyType: text("propertyType") } : {}), // empty clears it, like the other fields
      ...(text("company") ? { company: text("company") } : {}), ...(text("space") ? { space: Number(text("space")) } : {}),
      ...(text("condition") ? { condition: text("condition") } : {}), ...(text("budget") ? { budget: text("budget"), budgetUnit } : {}), ...(text("note") ? { note: text("note") } : {}),
      ...(text("kind") === "broker" ? { phoneOwner } : {}),
      ...(fields.edits("phones") && text("email") ? { email: text("email") } : {}), // left out when fixed: the API keeps it
      ...(fields.edits("phones") ? { whatsappUsername: text("whatsappUsername") } : {}), // empty clears it
    });
    await refresh(l.id);
    onClose();
  }, t("savedAudit")));
  return (
    <Modal title={t("editTitle", { name: l.name })} onClose={onClose}>
      <form key={settings ? "ready" : "loading"} className="grid" onSubmit={save}>
        <Field label={t("kind")} req><select name="kind" value={leadKind} onChange={(e) => setLeadKind(e.target.value)}><option value="client">{t("client")}</option><option value="broker">Broker</option></select></Field>
        <Field label={t("name")} req><input name="name" required minLength={2} maxLength={120} defaultValue={l.name} /></Field>
        {only("company", <Field label={t("company")}><input name="company" maxLength={160} value={company} onChange={(e) => setCompany(e.target.value)} /></Field>)}
        {/* a changed company that may be the sheet's spelled another way (client, 22 Nov) */}
        {only("company", company.trim() && !sameName(company, l.company ?? "") ? <CloseCompanies name={company} onPick={setCompany} /> : null)}
        {only("phones", <Field label={t("phones")} req={leadNeedsPhone(l.channel, wa)}><textarea name="phones" required={leadNeedsPhone(l.channel, wa)} defaultValue={l.phones.join("\n")} />
          {!leadNeedsPhone(l.channel) && <small className="hint">{t("phoneOptional")}</small>}
          {leadKind === "broker" && (
            <div className="seg" role="group" aria-label={t("phoneOwner")} style={{ marginTop: 8 }}>
              <button type="button" aria-pressed={phoneOwner === "broker"} onClick={() => setPhoneOwner("broker")}>{t("phoneOfBroker")}</button>
              <button type="button" aria-pressed={phoneOwner === "client"} onClick={() => setPhoneOwner("client")}>{t("phoneOfClient")}</button>
            </div>
          )}</Field>)}
        {only("phones", <Field label={t("whatsappUsername")}><input name="whatsappUsername" dir="ltr" maxLength={80} placeholder="@username" value={wa} onChange={(e) => setWa(e.target.value)} /></Field>)}
        {only("phones", <Field label={t("email")}><input name="email" type="email" dir="ltr" maxLength={160} placeholder="name@example.com" defaultValue={l.email ?? ""} /></Field>)}{/* client 2/12: optional, goes with the mobiles (M-09) */}
        {only("area", <Field label="Area">
          <select name="area" defaultValue={l.area}>{withCurrent(activeValues(settings?.areas ?? []), l.area).map((a) => <option key={a} value={a}>{serverText(a)}</option>)}</select>
        </Field>)}
        {only("type", <Field label="Type"><select name="type" defaultValue={l.type}>{TYPES.map((x) => <option key={x} value={x}>{serverText(x)}</option>)}</select></Field>)}
        {only("propertyType", <Field label={t("propertyType")}><select name="propertyType" defaultValue={l.propertyType ?? ""}><option value="">—</option>{PROPERTY_TYPES.map((x) => <option key={x} value={x}>{serverText(x)}</option>)}</select></Field>)}
        {only("space", <Field label="Space"><input name="space" type="number" min="1" step="1" defaultValue={l.space ?? ""} /></Field>)}
        {only("condition", <Field label="Condition">
          <select name="condition" defaultValue={l.condition ?? ""}>
            <option value="">—</option>{withCurrent(activeValues(settings?.finishings ?? []), l.condition).map((c) => <option key={c} value={c}>{serverText(c)}</option>)}
          </select>
        </Field>)}
        {only("budget", <Field label="Budget"><MoneyInput name="budget" defaultValue={l.budget ?? ""} />
          <div className="seg" role="group" aria-label={t("budgetUnit")} style={{ marginTop: 8 }}>
            <button type="button" aria-pressed={budgetUnit === "total"} onClick={() => setBudgetUnit("total")}>{t("budgetTotal")}</button>
            <button type="button" aria-pressed={budgetUnit === "sqm"} onClick={() => setBudgetUnit("sqm")}>{t("budgetSqm")}</button>
          </div></Field>)}
        {only("note", <Field label="Note" wide><textarea name="note" maxLength={2000} defaultValue={l.note ?? ""} /></Field>)}
        <div className="row end wide"><button className="btn">{t("save")}</button></div>
      </form>
    </Modal>
  );
}
