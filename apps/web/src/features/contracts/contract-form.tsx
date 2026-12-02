"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { type ContractDetail, type ContractParty, ContractTerms, type PaperLink, type PaperRow, type StoredFile, requestPlan } from "@places/contracts";
import { type ContractCurrency, type ContractKind, type PlanLine, gracePeriod, planValue, toDecimal } from "@places/domain";
import { DateInput, Field, Icon, Modal, Note, Table, Tabs, onFormSubmit, useAction } from "@/components/ui";
import { FileUpload } from "@/components/file-upload";
import { api } from "@/lib/api";
import { day, moneyIn } from "@/lib/format";
import { useMe } from "@/lib/me";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRefreshContracts } from "./use-contracts";

type Language = "ar" | "ar-en";
interface Range { from: string; to: string; percent: string }
const RENT = { signedOn: "", startsOn: "", years: "1", months: "0", monthlyRent: "", everyMonths: "1", advanceMonths: "0", depositMonths: "0" };
// a sale is cash unless «تقسيط» is picked (client 29/11: no installment fields on a cash sale)
const SALE = { signedOn: "", deliveryOn: "", price: "", cash: true, downPayment: "0", count: "2", everyMonths: "1" };
const int = (s: string) => (s.trim() === "" ? 0 : Number(s));

/** The terms as the API takes them, from what's typed (a bad field is caught by ContractTerms and shown, not sent). */
function termsOf(kind: ContractKind, rent: typeof RENT, ranges: Range[], sale: typeof SALE) {
  return kind === "rent"
    ? { kind, ...rent, years: int(rent.years), months: int(rent.months), everyMonths: int(rent.everyMonths), advanceMonths: int(rent.advanceMonths), depositMonths: int(rent.depositMonths),
        monthlyRent: rent.monthlyRent.trim(), escalations: ranges.map((r) => ({ from: int(r.from), to: int(r.to), percent: Number(r.percent || 0) })) }
    : { kind, ...sale, deliveryOn: sale.deliveryOn || undefined, price: sale.price.trim(), downPayment: sale.downPayment.trim() || "0", count: int(sale.count), everyMonths: int(sale.everyMonths) };
}

/**
 * «عقد إيجار» / «عقد بيع» in «المستندات» (client 29/11, moved there 2/12): the salesperson asks for a contract — the
 * deal (optional: linked to a Done Deal it goes on into «العقود والتحصيل» with its installments), the language, then the
 * data — and sees the table it will make before sending. Operations writes the contract and uploads it. The same form
 * fixes a contract's data later (`edit`); after the upload its money is locked (M-11 2.2).
 */
export function ContractForm({ edit, doc, onClose, onSaved }: { edit?: ContractDetail; doc?: { templateId: string; kind: ContractKind; name: string }; onClose: () => void; onSaved: (id: string) => void }) {
  const t = useTranslations("contracts");
  const run = useAction();
  const refresh = useRefreshContracts();
  const { can } = useMe();
  const qc = useQueryClient();
  const form = useQuery({ queryKey: ["papers", "deals"], queryFn: () => api.get<PaperLink[]>("/papers/deals"), enabled: !edit });
  const deals = form.data ?? [];
  const old = edit?.terms;
  const [step, setStep] = useState<1 | 2>(edit ? 2 : 1);
  const [dealId, setDealId] = useState("");
  const kind: ContractKind = edit?.kind ?? doc?.kind ?? "rent";
  const [language, setLanguage] = useState<Language>((edit?.language as Language | undefined) ?? "ar");
  const [currency, setCurrency] = useState<ContractCurrency>(edit?.currency ?? "EGP");
  const [rent, setRent] = useState(old?.kind === "rent" ? {
    signedOn: old.signedOn, startsOn: old.startsOn, years: String(old.years), months: String(old.months), monthlyRent: old.monthlyRent,
    everyMonths: String(old.everyMonths), advanceMonths: String(old.advanceMonths), depositMonths: String(old.depositMonths),
  } : RENT);
  const [ranges, setRanges] = useState<Range[]>(old?.kind === "rent" ? old.escalations.map((r) => ({ from: String(r.from), to: String(r.to), percent: String(r.percent) })) : []);
  const [sale, setSale] = useState(old?.kind === "sale" ? {
    signedOn: old.signedOn, deliveryOn: old.deliveryOn ?? "", price: old.price, cash: old.cash, downPayment: old.downPayment, count: String(old.count), everyMonths: String(old.everyMonths),
  } : SALE);
  const [address, setAddress] = useState(edit?.address ?? "");
  const [space, setSpace] = useState(edit?.space ? String(edit.space) : "");
  const [first, setFirst] = useState<ContractParty>(edit?.first ?? {});
  const [second, setSecond] = useState<ContractParty>(edit?.second ?? {});
  const [files, setFiles] = useState<StoredFile[]>([]);
  // after the upload the money goes through «تغيير قيمة العقد» (M-11 2.2): Operations fixes the rest only
  const locked = !!edit && edit.status !== "Requested";
  const asRequester = !!edit && edit.status === "Requested" && can("contracts", "create");

  const parsed = ContractTerms.safeParse(termsOf(kind, rent, ranges, sale));
  const made = parsed.success ? requestPlan(parsed.data) : { problem: parsed.error.issues[0]!.message };

  const send = () => {
    if ("problem" in made || !parsed.success) return;
    const body = {
      language, address: address.trim() || undefined, space: space ? Number(space) : undefined, first, second, attachments: files.map((f) => f.id),
      ...(locked ? {} : { currency, terms: parsed.data }),
    };
    return run(async () => {
      const c = !edit ? await api.post<PaperRow>("/papers", { templateId: doc?.templateId, ...(dealId ? { dealId } : {}), contract: body })
        : await api.patch<ContractDetail>(asRequester ? `/contracts/${edit.id}` : `/contracts/${edit.id}/data`, body);
      await (edit ? refresh() : qc.invalidateQueries({ queryKey: ["papers"] }));
      onSaved(c.id);
    }, t(edit ? "request.fixed" : "request.sent"));
  };

  return (
    <Modal title={edit ? t("request.editTitle", { code: edit.code }) : doc?.name ?? ""} onClose={onClose}>
      {step === 1 ? (
        <form className="grid" onSubmit={onFormSubmit(() => setStep(2))}>
          <Field label={t("fields.deal")} wide>
            <select value={dealId} onChange={(e) => setDealId(e.target.value)}>
              <option value="">{form.isPending ? t("loading") : t("form.noDeal")}</option>
              {deals.map((x) => <option key={x.id} value={x.id}>{x.label} · {x.sub}</option>)}
            </select>
            <span className="hint">{t(dealId ? "form.withDeal" : "form.withoutDeal")}</span>
          </Field>
          <Choice label={t("request.language")} value={language} onChange={setLanguage} items={[["ar", t("language.ar")], ["ar-en", t("language.ar-en")]]} />
          <div className="row end wide"><span className="hint spacer">{t("request.step1Hint")}</span><button className="btn">{t("request.next")}</button></div>
        </form>
      ) : (
        <form className="grid" onSubmit={onFormSubmit(send)}>
          {!edit && <div className="row wide"><button type="button" className="btn ghost sm" onClick={() => setStep(1)}>{t("request.back")}</button><span className="hint">{t(`kind.${kind}`)} · {t(`language.${language}`)}</span></div>}
          {edit && <Choice label={t("request.language")} value={language} onChange={setLanguage} items={[["ar", t("language.ar")], ["ar-en", t("language.ar-en")]]} />}
          {locked && <div className="wide"><Note kind="warn">{t("request.locked")}</Note></div>}
          <fieldset className="grid wide" disabled={locked} style={{ border: 0, padding: 0, margin: 0 }}>
            <Choice label={t("request.currency")} value={currency} onChange={setCurrency} items={[["EGP", t("currency.EGP")], ["USD", t("currency.USD")]]} />
            {kind === "rent" ? <RentFields v={rent} set={setRent} ranges={ranges} setRanges={setRanges} /> : <SaleFields v={sale} set={setSale} />}
          </fieldset>
          <Field label={t("request.address")}><input value={address} onChange={(e) => setAddress(e.target.value)} maxLength={300} /></Field>
          <Field label={t("request.space")}><input type="number" min={1} step="0.01" inputMode="decimal" value={space} onChange={(e) => setSpace(e.target.value)} /></Field>
          <PartyFields title={t("request.first")} v={first} set={setFirst} />
          <PartyFields title={t("request.second")} v={second} set={setSecond} />
          <Field label={t("request.attachments")} wide>
            <div className="row">
              <FileUpload kind="pdf" onUploaded={(f) => setFiles((x) => [...x, f])} />
              <FileUpload kind="image" onUploaded={(f) => setFiles((x) => [...x, f])} />
            </div>
            {files.map((f) => <span key={f.id} className="chip"><Icon name="file" /> {f.name} <button type="button" className="btn ghost sm" aria-label={t("request.removeFile")} onClick={() => setFiles(files.filter((x) => x.id !== f.id))}><Icon name="x" /></button></span>)}
            <span className="hint">{t("request.attachmentsHint")}</span>
          </Field>
          <div className="wide">{"problem" in made ? <Note kind="warn">{made.problem}</Note> : <Preview plan={made.plan} endsOn={made.endsOn} currency={currency} grace={parsed.success && parsed.data.kind === "rent" ? gracePeriod(parsed.data.signedOn, parsed.data.startsOn) : null} />}</div>
          <div className="row end wide">
            <span className="hint spacer">{t(edit ? "request.fixHint" : "request.hint")}</span>
            <button className="btn" disabled={"problem" in made}><Icon name="check" />{t(edit ? "request.save" : "request.submit")}</button>
          </div>
        </form>
      )}
    </Modal>
  );
}

function Choice<K extends string>({ label, value, onChange, items }: { label: string; value: K; onChange: (k: K) => void; items: [K, string][] }) {
  return <Field label={label} wide><Tabs items={items} value={value} onChange={onChange} /></Field>;
}

function RentFields({ v, set, ranges, setRanges }: { v: typeof RENT; set: (v: typeof RENT) => void; ranges: Range[]; setRanges: (r: Range[]) => void }) {
  const t = useTranslations("contracts.rent");
  const on = (k: keyof typeof RENT) => (e: { target: { value: string } }) => set({ ...v, [k]: e.target.value });
  const setRange = (i: number, p: Partial<Range>) => setRanges(ranges.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const last = ranges.at(-1);
  return (
    <>
      <Field label={t("signedOn")} req><DateInput required value={v.signedOn} onChange={on("signedOn")} /></Field>
      <Field label={t("startsOn")} req><DateInput required value={v.startsOn} onChange={on("startsOn")} /></Field>
      <Field label={t("years")} req><input type="number" min={0} max={50} required value={v.years} onChange={on("years")} /></Field>
      <Field label={t("months")}><input type="number" min={0} max={11} value={v.months} onChange={on("months")} /></Field>
      <Field label={t("monthlyRent")} req><input required inputMode="decimal" type="number" min={1} step="0.01" value={v.monthlyRent} onChange={on("monthlyRent")} /></Field>
      <Field label={t("everyMonths")} req><input type="number" min={1} max={24} required value={v.everyMonths} onChange={on("everyMonths")} /></Field>
      <Field label={t("advanceMonths")}><input type="number" min={0} value={v.advanceMonths} onChange={on("advanceMonths")} /></Field>
      <Field label={t("depositMonths")}><input type="number" min={0} max={24} value={v.depositMonths} onChange={on("depositMonths")} /></Field>
      <Field label={t("escalations")} wide>
        {ranges.map((r, i) => (
          <div key={i} className="row">
            <span className="hint">{t("fromYear")}</span><input type="number" min={2} max={50} required value={r.from} onChange={(e) => setRange(i, { from: e.target.value })} aria-label={t("fromYear")} style={{ width: 70 }} />
            <span className="hint">{t("toYear")}</span><input type="number" min={2} max={50} required value={r.to} onChange={(e) => setRange(i, { to: e.target.value })} aria-label={t("toYear")} style={{ width: 70 }} />
            <input type="number" min={0} max={100} step="0.01" required value={r.percent} onChange={(e) => setRange(i, { percent: e.target.value })} aria-label={t("percent")} style={{ width: 80 }} /><span className="hint">%</span>
            <button type="button" className="btn ghost sm" aria-label={t("removeRange")} onClick={() => setRanges(ranges.filter((_, j) => j !== i))}><Icon name="x" /></button>
          </div>
        ))}
        <div className="row">
          <button type="button" className="btn ghost sm" onClick={() => { const from = String(last ? int(last.to) + 1 : 2); setRanges([...ranges, { from, to: from, percent: "" }]); }}><Icon name="plus" />{t("addRange")}</button>
          <span className="hint">{t("escalationsHint")}</span>
        </div>
      </Field>
    </>
  );
}

function SaleFields({ v, set }: { v: typeof SALE; set: (v: typeof SALE) => void }) {
  const t = useTranslations("contracts.sale");
  const on = (k: Exclude<keyof typeof SALE, "cash">) => (e: { target: { value: string } }) => set({ ...v, [k]: e.target.value });
  return (
    <>
      <Field label={t("signedOn")} req><DateInput required value={v.signedOn} onChange={on("signedOn")} /></Field>
      <Field label={t("deliveryOn")}><DateInput value={v.deliveryOn} onChange={on("deliveryOn")} /></Field>
      <Field label={t("price")} req><input required inputMode="decimal" type="number" min={1} step="0.01" value={v.price} onChange={on("price")} /></Field>
      <Choice label={t("payment")} value={v.cash ? "cash" : "installments"} onChange={(k) => set({ ...v, cash: k === "cash" })} items={[["cash", t("cashShort")], ["installments", t("installments")]]} />
      {!v.cash && <>
        <Field label={t("downPayment")}><input inputMode="decimal" type="number" min={0} step="0.01" value={v.downPayment} onChange={on("downPayment")} /></Field>
        <Field label={t("count")} req><input type="number" min={1} max={120} required value={v.count} onChange={on("count")} /></Field>
        <Field label={t("everyMonths")} req><input type="number" min={1} max={24} required value={v.everyMonths} onChange={on("everyMonths")} /></Field>
      </>}
    </>
  );
}

function PartyFields({ title, v, set }: { title: string; v: ContractParty; set: (v: ContractParty) => void }) {
  const t = useTranslations("contracts.party");
  const on = (k: keyof ContractParty) => (e: { target: { value: string } }) => set({ ...v, [k]: e.target.value });
  return (
    <fieldset className="grid wide card flat" style={{ margin: 0 }}>
      <legend className="hint">{title}</legend>
      <Field label={t("company")}><input value={v.company ?? ""} onChange={on("company")} maxLength={200} /></Field>
      <Field label={t("representative")}><input value={v.representative ?? ""} onChange={on("representative")} maxLength={200} /></Field>
      <Field label={t("register")}><input value={v.register ?? ""} onChange={on("register")} maxLength={50} /></Field>
      <Field label={t("nationalId")}><input value={v.nationalId ?? ""} onChange={on("nationalId")} inputMode="numeric" pattern="\d{14}" maxLength={14} /></Field>
      <Field label={t("email")}><input type="email" value={v.email ?? ""} onChange={on("email")} /></Field>
    </fieldset>
  );
}

/** The table the request makes, as the API will save it (the same rule from @places/contracts). */
export function Preview({ plan, endsOn, currency, grace }: { plan: PlanLine[]; endsOn: string; currency: string; grace: { months: number; days: number } | null }) {
  const t = useTranslations("contracts");
  const deposit = plan.filter((l) => l.kind === "deposit").reduce((s, l) => s + l.amount, 0);
  return (
    <section className="card flat">
      <div className="card-head"><h3><span className="ico"><Icon name="calendar" /></span><span>{t("request.preview")}<small>{t("request.previewSub", { count: plan.length, value: moneyIn(toDecimal(planValue(plan)), currency), end: day(endsOn) })}</small></span></h3></div>
      {grace && <p className="hint">{t("request.grace", { months: grace.months, days: grace.days })} · {t("request.deposit", { amount: moneyIn(toDecimal(deposit), currency) })}</p>}
      <Table head={[t("drawer.due"), t("request.line"), t("fields.amount")]} rows={plan.map((l) => [day(l.dueOn), t(`line.${l.kind}`), <span key="a" className="n">{moneyIn(toDecimal(l.amount), currency)}</span>])} />
    </section>
  );
}
