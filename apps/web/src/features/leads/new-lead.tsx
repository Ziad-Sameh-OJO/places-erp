"use client";
import { type ReactNode, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { PROPERTY_TYPES, channelTypesOf, keepsCompaniesSheet, leadNeedsPhone, sameName, needsReferrer } from "@places/domain";
import { activeValues, type AreaRoute, type CreatedLead, type DuplicateCheckResult, UNKNOWN_CATEGORY } from "@places/contracts";
import { Field, Modal, Note, onFormSubmit, useToast, MoneyInput } from "@/components/ui";
import { api } from "@/lib/api";
import { useFields, useMe } from "@/lib/me";
import { serverText } from "@/lib/server-text";
import { useLeadOptions, useSettings } from "./use-leads";
import { TagPicker, askTags, useTags } from "./lead-tags";
import { CloseCompanies, useSettled } from "./company-names";

const TYPES = ["Rent", "Resale", "Primary", "Income"] as const; // requirements M-01 (the demo leaves Primary out)
/** «رقم في كل سطر» (or commas), digits only, as the API normalises them. */
// client 17/12: a mobile goes as typed (any length or symbol); one per line (or a comma between)
const phonesOf = (text: string) => text.split(/[\n,]/).map((p) => p.trim()).filter(Boolean);
/** The API's «العميل ده موجود (L-…) · …» (sent to Operations), in whichever language the error came in. */
function sentToOperations(msg: string) {
  const [head = "", tail = ""] = serverText("العميل ده موجود (\u0000) · اتبعت للأوبريشن تقرر").split("\u0000");
  return msg.startsWith(head) && msg.endsWith(tail);
}

/**
 * Demo «ليد جديد». Routing is the API's: a salesperson's own lead stays theirs, Telesales chooses «يفضل عندي» or
 * «التوزيع», Operations may pick a salesperson by hand (uses up their turn), everyone else goes by area.
 * A mobile we already have is flagged while typing; only someone who may open that lead gets a link to it (M-01 Q7).
 */
/**
 * `kind`: the tab the list is on — the brokers tab opens the form on «Broker» (demo). `from`: «حوّله ليد» on a Calls row
 * (client 2/12) — the row's number, name, company and the sheet's channel filled in, saved through the row's own path.
 */
export function NewLead({ onClose, onOpenLead, kind = "client", from }: {
  onClose: () => void; onOpenLead: (id: string) => void; kind?: "client" | "broker";
  from?: { path: string; name: string | null; company: string | null; phone: string; channel: string | null };
}) {
  const t = useTranslations("leads.form");
  const { me, can } = useMe();
  const toast = useToast();
  const qc = useQueryClient();
  const settings = useSettings();
  const options = useLeadOptions();
  // M-09: a hidden field isn't in the form, a read-only one is locked (a new lead starts it empty). Mobile, Area, Type
  // and Channel are what a lead can't be saved without: they stay typeable here (the API takes them on a new lead).
  const fields = useFields("leads");
  const only = (key: string, node: ReactNode, required = false) =>
    !fields.shows(key) ? null : required || fields.edits(key) ? node : <fieldset key={key} className="field-lock" disabled>{node}</fieldset>;
  const [phones, setPhones] = useState(from?.phone ?? "");
  const [channel, setChannel] = useState(from?.channel ?? "");
  const [area, setArea] = useState("");
  const [leadType, setLeadType] = useState<string>("Rent"); // client 17/12: «بتروح لـ» follows the type's line (sale / rent)
  const [company, setCompany] = useState(from?.company ?? "");
  const [wa, setWa] = useState(""); // client 10/12: with a WhatsApp username the mobile may come later
  // client 17/12: a broker's lead asks whose the mobile is, and its company stays out of the Companies sheet
  const [leadKind, setLeadKind] = useState<string>(kind);
  const broker = leadKind === "broker";
  const [phoneOwner, setPhoneOwner] = useState<"broker" | "client">("broker");
  // client 17/12: the budget as the total, or per m²
  const [budgetUnit, setBudgetUnit] = useState<"total" | "sqm">("total");
  const [busy, setBusy] = useState(false);
  const checked = phonesOf(useSettled(phones)).map((p) => p.replace(/\D/g, "")).filter((p) => /^01[0-25]\d{8}$/.test(p));
  const dup = useQuery({
    queryKey: ["lead-dup", checked.join(",")], enabled: checked.length > 0,
    queryFn: () => api.get<DuplicateCheckResult>(`/leads/duplicate-check?phones=${checked.join(",")}`),
  }).data?.hit;
  const isTelesales = !!me?.roles.includes("telesales");
  const keepsSheet = keepsCompaniesSheet(me?.roles ?? []); // Telesales and the admin add to «شيت الشركات» (M-01 2.1); the API decides
  const ownLead = me?.scope === "own" && !isTelesales;
  const byHand = can("leads", "approve") && !!options.data?.assignable.length; // the people the API takes (role sales), not every lead holder
  const campaigns = (options.data?.campaigns ?? []).filter((c) => c.channel === channel);
  const channelTypes = channelTypesOf(settings.data?.channelTypes ?? {}, channel);
  // demo «بتروح لـ: …» (1.30): who the area's rotation would send it to — not shown on a salesperson's own lead
  const route = useQuery({
    queryKey: ["area-route", area, leadType], enabled: !!area && !ownLead,
    queryFn: () => api.get<AreaRoute>(`/leads/routing/area?area=${encodeURIComponent(area)}&type=${encodeURIComponent(leadType)}`),
  }).data?.salespeople;
  // «اكتب أو اختار من شيت الشركات» (1.20): a name that isn't in the sheet is a new company
  const typedCompany = useSettled(company.trim());
  const sheetNames = useQuery({ queryKey: ["company-names", typedCompany], enabled: !!typedCompany, queryFn: () => api.get<string[]>(`/companies/names?q=${encodeURIComponent(typedCompany)}`) }).data;
  // the same name spelled another way («اعمار» / «إعمار») is the sheet's company, not a new one (client, 22 Nov)
  const newCompany = !!typedCompany && !!sheetNames && !sheetNames.some((n) => sameName(n, typedCompany));

  const { tags: canTag } = useTags();
  const [tagIds, setTagIds] = useState<string[]>([]);
  const save = async (f: FormData) => {
    const text = (k: string) => String(f.get(k) ?? "").trim();
    const body = {
      name: text("name"), kind: text("kind") === "broker" ? "broker" : "client", phones: phonesOf(text("phones")), area: text("area"), type: text("type"), channel: text("channel"),
      ...(text("channelType") ? { channelType: text("channelType") } : {}), // 22 Nov
      ...(needsReferrer(text("channel")) ? { referrerName: text("referrerName") } : {}), // client 17/12
      ...(text("propertyType") ? { propertyType: text("propertyType") } : {}), // 14.6: optional
      ...(text("company") ? { company: text("company") } : {}), ...(text("space") ? { space: Number(text("space")) } : {}),
      ...(text("condition") ? { condition: text("condition") } : {}), ...(text("budget") ? { budget: text("budget"), budgetUnit } : {}),
      ...(text("kind") === "broker" ? { phoneOwner } : {}),
      ...(text("campaignId") ? { campaignId: text("campaignId") } : {}), ...(text("assignToId") ? { assignToId: text("assignToId") } : {}),
      ...(isTelesales ? { keep: text("keep") === "keep" } : {}), ...(text("companyCategory") && text("company") && text("kind") !== "broker" ? { companyCategory: text("companyCategory") } : {}), ...(text("note") ? { note: text("note") } : {}),
      ...(text("email") ? { email: text("email") } : {}), ...(text("whatsappUsername") ? { whatsappUsername: text("whatsappUsername") } : {}),
    };
    setBusy(true);
    try {
      const lead = await api.post<CreatedLead>(from?.path ?? "/leads", body);
      toast(lead.assignedTo === null ? t("savedNoSales")
        : lead.ownedByTelesales || ownLead ? t("savedYours") : t("savedTo", { name: lead.assignedTo.name }));
      // Tags (client, 11 Nov): asked once the lead exists; a refused tag doesn't undo the lead
      if (tagIds.length) await askTags(lead.id, tagIds).then(() => toast(t("tagsAsked", { n: tagIds.length })), (e: unknown) => toast(e instanceof Error ? e.message : t("error")));
      onClose();
    } catch (e) {
      const msg = e instanceof Error ? e.message : t("error");
      toast(msg);
      if (sentToOperations(msg)) onClose(); // sent to Operations: nothing more to do here (demo)
    } finally {
      setBusy(false);
      await Promise.all([qc.invalidateQueries({ queryKey: ["leads"] }), qc.invalidateQueries({ queryKey: ["leads-summary"] }), qc.invalidateQueries({ queryKey: ["lead-duplicates"] })]);
    }
  };

  return (
    <Modal title={t("newTitle")} onClose={onClose}>
      <form className="grid" onSubmit={onFormSubmit(save)}>
        <Field label={t("kind")} req><select name="kind" value={leadKind} onChange={(e) => setLeadKind(e.target.value)}><option value="client">{t("client")}</option><option value="broker">Broker</option></select></Field>
        <Field label={t("name")} req><input name="name" required minLength={2} maxLength={120} defaultValue={from?.name ?? ""} /></Field>
        {only("company", <Field label={t("company")}>
          <input name="company" maxLength={160} placeholder={t("companyPlaceholder")} list="coList" value={company} onChange={(e) => setCompany(e.target.value)} />
          <datalist id="coList">{(sheetNames ?? []).map((n) => <option key={n} value={n} />)}</datalist>
        </Field>)}
        {newCompany && fields.edits("company") && <CloseCompanies name={company} onPick={setCompany} />}
        {newCompany && fields.edits("company") && broker && <div className="wide"><Note>{t("brokerCompanyNote")}</Note></div>}
        {newCompany && fields.edits("company") && !broker && (keepsSheet
          ? <Field label={t("companyCategory")} req>
            <select name="companyCategory" required defaultValue="">
              <option value="" disabled>{t("pickCategory")}</option>
              <option value={UNKNOWN_CATEGORY}>{t("unknownCategory")}</option>
              {activeValues(settings.data?.companyCategories ?? []).map((c) => <option key={c} value={c}>{serverText(c)}</option>)}
            </select>
            <small className="hint">{t("straightToSheet", { name: typedCompany })}</small>
          </Field>
          // client 10/12: anyone may suggest the category (optional); it goes to Telesales with the company to confirm
          : <><Field label={t("companyCategory")}>
            <select name="companyCategory" defaultValue="">
              <option value="">{t("noCategory")}</option>
              <option value={UNKNOWN_CATEGORY}>{t("unknownCategory")}</option>
              {activeValues(settings.data?.companyCategories ?? []).map((c) => <option key={c} value={c}>{serverText(c)}</option>)}
            </select>
          </Field>
          <div className="wide"><Note>{t("newCompanyNote", { name: typedCompany })}</Note></div></>)}
        {/* a «Safwat Deals» lead may have no mobile (client 2/12) */}
        {only("phones", <Field label={t("phones")} req={leadNeedsPhone(channel, wa)}>
          <textarea name="phones" required={leadNeedsPhone(channel, wa)} placeholder="01xxxxxxxxx" value={phones} onChange={(e) => setPhones(e.target.value)} />
          {!leadNeedsPhone(channel) ? <small className="hint">{t("phoneOptional")}</small> : wa.trim() && !phones.trim() ? <small className="hint">{t("phoneLater")}</small> : null}
          {broker && (
            <div className="seg" role="group" aria-label={t("phoneOwner")} style={{ marginTop: 8 }}>
              <button type="button" aria-pressed={phoneOwner === "broker"} onClick={() => setPhoneOwner("broker")}>{t("phoneOfBroker")}</button>
              <button type="button" aria-pressed={phoneOwner === "client"} onClick={() => setPhoneOwner("client")}>{t("phoneOfClient")}</button>
            </div>
          )}
        </Field>, true)}
        {only("phones", <Field label={t("whatsappUsername")}><input name="whatsappUsername" dir="ltr" maxLength={80} placeholder="@username" value={wa} onChange={(e) => setWa(e.target.value)} /></Field>, true)}
        {only("phones", <Field label={t("email")}><input name="email" type="email" dir="ltr" maxLength={160} placeholder="name@example.com" /></Field>, true)}{/* client 2/12: optional, goes with the mobiles (M-09) */}
        {dup && (
          <div className="wide">
            <Note kind="warn">
              {t.rich("duplicate", { code: dup.code, b: (c) => <b className="mono">{c}</b> })}
              {dup.leadId && <> <button type="button" className="link" onClick={() => onOpenLead(dup.leadId!)}>{t("openLead")}</button></>}
            </Note>
          </div>
        )}
        {only("area", <Field label="Area" req>
          <select name="area" required value={area} onChange={(e) => setArea(e.target.value)}><option value="">{t("pick")}</option>{activeValues(settings.data?.areas ?? []).map((a) => <option key={a} value={a}>{serverText(a)}</option>)}</select>
          {route && <small className="hint">{route.length ? t("routesTo", { names: route.map((p) => p.name).join(t("nameSep")) }) : t("routesToOps")}</small>}
        </Field>, true)}
        {only("type", <Field label="Type"><select name="type" value={leadType} onChange={(e) => setLeadType(e.target.value)}>{TYPES.map((x) => <option key={x} value={x}>{serverText(x)}</option>)}</select></Field>, true)}
        {only("propertyType", <Field label={t("propertyType")}><select name="propertyType"><option value="">—</option>{PROPERTY_TYPES.map((x) => <option key={x} value={x}>{serverText(x)}</option>)}</select></Field>)}
        {only("space", <Field label={t("spaceM")}><input name="space" type="number" min="1" step="1" /></Field>)}
        {only("condition", <Field label="Condition"><select name="condition"><option value="">—</option>{activeValues(settings.data?.finishings ?? []).map((c) => <option key={c} value={c}>{serverText(c)}</option>)}</select></Field>)}
        {only("budget", <Field label="Budget">
          <MoneyInput name="budget" />
          <div className="seg" role="group" aria-label={t("budgetUnit")} style={{ marginTop: 8 }}>
            <button type="button" aria-pressed={budgetUnit === "total"} onClick={() => setBudgetUnit("total")}>{t("budgetTotal")}</button>
            <button type="button" aria-pressed={budgetUnit === "sqm"} onClick={() => setBudgetUnit("sqm")}>{t("budgetSqm")}</button>
          </div>
        </Field>)}
        {only("channel", <Field label="Channel" req>
          <select name="channel" required value={channel} onChange={(e) => setChannel(e.target.value)}>
            <option value="">{t("pick")}</option>{activeValues(settings.data?.channels ?? []).map((c) => <option key={c} value={c}>{serverText(c)}</option>)}
          </select>
        </Field>, true)}
        {/* client 17/12: the «Referral» channel asks who referred the client — required, and only then */}
        {needsReferrer(channel) && <Field label={t("referrerName")} req><input name="referrerName" required maxLength={120} placeholder={t("referrerPlaceholder")} /></Field>}
        {/* «نوع الـ Channel» (client, 22 Nov): only for a channel that has types in the settings */}
        {channelTypes.length > 0 && only("channel", <Field label={t("channelType")}>
          <select name="channelType" defaultValue="" key={channel}>
            <option value="">—</option>{channelTypes.map((x) => <option key={x} value={x}>{serverText(x)}</option>)}
          </select>
        </Field>)}
        {only("campaign", <Field label="Campaign name">
          <select name="campaignId">
            {channel ? <><option value="">—</option>{campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</> : <option value="">{t("channelFirst")}</option>}
          </select>
        </Field>)}
        {ownLead && <p className="hint wide">{t("ownLead")}</p>}
        {byHand && (
          <Field label="Sales">
            <select name="assignToId"><option value="">{t("autoByArea")}</option>{options.data!.assignable.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
            <small className="hint">{t("byHandNote")}</small>
          </Field>
        )}
        {isTelesales && (
          <Field label={t("goesTo")}>
            <select name="keep"><option value="route">{t("route")}</option><option value="keep">{t("keep")}</option></select>
          </Field>
        )}
        {canTag && <Field label={t("tags")} wide><TagPicker value={tagIds} onChange={setTagIds} /></Field>}
        {only("note", <Field label="Note" wide><textarea name="note" maxLength={2000} /></Field>)}
        <div className="row end wide">
          <button type="button" className="btn ghost" onClick={onClose}>{t("cancel")}</button>
          <button className="btn" disabled={busy}>{dup ? t("sendToOps") : t("saveLead")}</button>
        </div>
      </form>
    </Modal>
  );
}
