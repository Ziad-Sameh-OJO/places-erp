"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import type { ContractDetail, ContractParty, InstallmentRow, StoredFile } from "@places/contracts";
import { atRate, fromDecimal, toDecimal } from "@places/domain";
import { DateInput, Chip, Empty, Field, Icon, Modal, Note, Table, onFormSubmit, useAction, MoneyInput } from "@/components/ui";
import { Drawer } from "@/components/blocks";
import { FileUpload } from "@/components/file-upload";
import { useFields, useMe } from "@/lib/me";
import { api } from "@/lib/api";
import { day, money, moneyIn } from "@/lib/format";
import { INSTALLMENT_TONE, openContractFile, statusChip, useContract, useRefreshContracts } from "./use-contracts";
import { ContractActions } from "./contract-actions";
import { ContractForm } from "./contract-form";
import { useRecent } from "@/lib/quick";

/** The demo's contract drawer (clients.js ctDrawer): the renewal note, the details, then the installment table. */
export function ContractDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations("contracts");
  const q = useContract(id);
  const run = useAction();
  const { can } = useMe();
  const [paying, setPaying] = useState<InstallmentRow | null>(null);
  const [editing, setEditing] = useState(false);
  const fields = useFields("contracts"); // M-09: hidden rows and columns are gone; read-only ones can't be changed
  const c = q.data;
  useRecent("contract", id, c?.code); // 0.14
  if (!c) return <Drawer title={q.error ? t("drawer.notFound") : t("loading")} onClose={onClose}><Empty text={q.error?.message ?? t("loading")} icon="clock" /></Drawer>;
  const [tone, label] = statusChip(c, t("endingSoon"), t("requested"));
  const requested = c.status === "Requested";
  const m = (s: string | null) => moneyIn(s, c.currency);
  const kv = ([
    ["client", t("fields.client"), c.client], ["unitCode", t("fields.unit"), <span key="u" className="mono">{c.unitCode}</span>], ["dealCode", t("fields.deal"), <span key="d" className="mono">{c.dealCode}</span>],
    ["kind", t("request.kind"), `${t(`kind.${c.kind}`)} · ${t(`language.${c.language === "ar-en" ? "ar-en" : "ar"}`)} · ${t(`currency.${c.currency}`)}`],
    ...(c.signedOn ? [["signedOn", t("rent.signedOn"), day(c.signedOn)] as [string, string, React.ReactNode]] : []),
    ["startsOn", t("fields.starts"), day(c.startsOn)], ["endsOn", t("fields.ends"), day(c.endsOn)],
    ...(c.grace ? [["grace", t("drawer.grace"), t("drawer.graceValue", { months: c.grace.months, days: c.grace.days })] as [string, string, React.ReactNode]] : []),
    ["value", t("fields.value"), m(c.value)],
    ...(Number(c.deposit) > 0 ? [["installments", t("drawer.deposit"), m(c.deposit)] as [string, string, React.ReactNode]] : []),
    // a request's increases are by year ranges (below); the single yearly % is the contracts uploaded before requests
    ...(c.terms ? [] : [["escalation", t("drawer.escalation"), `${c.escalation}%`]] as [string, string, React.ReactNode][]),
    // «قيمة السنة الجاية»: a request's rent by its year ranges (client 29/11); a sale isn't renewed
    ...(c.kind === "rent" ? [["nextYearValue", t("drawer.nextYear"), m(c.nextYearValue)]] as [string, string, React.ReactNode][] : []),
    ...(c.address ? [["address", t("request.address"), c.address] as [string, string, React.ReactNode]] : []),
    ...(c.space ? [["space", t("request.space"), `${c.space} m²`] as [string, string, React.ReactNode]] : []),
    ...(c.requestedBy ? [["requestedBy", t("drawer.requestedBy"), c.requestedBy] as [string, string, React.ReactNode]] : []),
    ["file", t("drawer.file"), c.file ? <button key="f" type="button" className="btn ghost sm" onClick={() => void run(() => openContractFile(c.id))}><Icon name="file" />{c.file.name}</button> : "—"],
  ] satisfies [string, string, React.ReactNode][]).filter(([k]) => fields.shows(k)).map(([, k, v]) => [k, v] as const);
  const paidShown = fields.shows("paid");
  // client 29/11: the requester fixes the request; Operations / the Office Manager also after the upload
  const fixable = (requested && (can("contracts", "create") || can("contracts", "import"))) || (c.status === "Active" && can("contracts", "import"));
  return (
    <Drawer title={t("drawer.title", { code: c.code })} sub={`${c.client} · ${c.unitCode}`} chips={<Chip tone={tone}>{label}</Chip>} onClose={onClose}>
      {requested && <Note>{t("drawer.requestNote")}</Note>}
      {c.endReason && <Note kind="warn"><b>{t("drawer.terminatedOn", { date: day(c.endedOn) })}</b> {c.endReason}{fields.shows("penalty") && c.penalty && Number(c.penalty) > 0 ? t("drawer.penalty", { amount: money(c.penalty) }) : ""}{t("drawer.unitBack")}</Note>}
      {c.status === "Ended" && <Note>{t("drawer.ended", { date: day(c.endedOn) })}</Note>}
      {c.endingSoon && <Note kind="warn">{t.rich("drawer.endingSoon", { days: String(c.daysLeft), count: c.daysLeft, b: (ch) => <b>{ch}</b> })}</Note>}
      {requested && can("contracts", "import") && fields.edits("file") && <UploadForm c={c} />}
      <dl className="kv">{kv.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <Terms c={c} />
      <Parties c={c} />
      {c.attachments.length > 0 && <div className="row">{c.attachments.map((f) => <button key={f.id} type="button" className="btn ghost sm" onClick={() => void run(() => openContractFile(c.id, f.id))}><Icon name={f.mime.startsWith("image/") ? "image" : "file"} />{f.name}</button>)}</div>}
      {fixable && <div className="row end"><button type="button" className="btn ghost sm" onClick={() => setEditing(true)}><Icon name="file" />{t("request.edit")}</button></div>}
      {fields.shows("installments") && <section className="card flat">
        <div className="card-head"><h3><span className="ico"><Icon name="calendar" /></span><span>{t(requested ? "request.preview" : "drawer.installments")}</span></h3></div>
        <Table head={[t("drawer.due"), t("fields.amount"), ...(paidShown ? [t("drawer.paid")] : []), t("fields.status"), ""]} rows={c.installments.map((i, k) => [
          <span key="d">{day(i.dueOn)} {i.kind !== "installment" && <small className="hint">{t(`line.${i.kind}`)}</small>}</span>,
          <span key="a" className="n">{m(i.amount)}</span>, ...(paidShown ? [<span key="p" className="n">{m(i.paid)}</span>] : []),
          <Chip key="s" tone={INSTALLMENT_TONE[i.state]}>{t(`installment.${i.state}`)}</Chip>,
          <div key={`x${k}`} className="row">
            {i.payments.map((p) => <a key={p.id} className="btn ghost sm" href={`/api/v1/contracts/payments/${p.id}/receipt`} target="_blank" rel="noreferrer" title={`${m(p.amount)}${p.amountEgp ? ` = ${money(p.amountEgp)} (${p.rate})` : ""} · ${day(p.paidOn)}`}><Icon name="file" />{t("receipt", { no: p.receiptNo })}</a>)}
            {i.id && i.state !== "paid" && can("contracts", "edit") && fields.edits("paid") && <button type="button" className="btn sm" onClick={() => setPaying(i)}>{t("drawer.pay")}</button>}
          </div>,
        ])} />
      </section>}
      {paying && <PayForm i={paying} currency={c.currency} onClose={() => setPaying(null)} />}
      {editing && <ContractForm edit={c} onClose={() => setEditing(false)} onSaved={() => setEditing(false)} />}
      <ContractActions c={c} />
    </Drawer>
  );
}

/** What the salesperson asked for (client 29/11): the rent's or the sale's numbers. */
function Terms({ c }: { c: ContractDetail }) {
  const t = useTranslations("contracts");
  const x = c.terms;
  if (!x) return null;
  const m = (s: string) => moneyIn(s, c.currency);
  const rows: [string, string][] = x.kind === "rent" ? [
    [t("drawer.duration"), t("drawer.durationValue", { years: x.years, months: x.months })], [t("rent.monthlyRent"), m(x.monthlyRent)],
    [t("rent.everyMonths"), String(x.everyMonths)], [t("rent.advanceMonths"), String(x.advanceMonths)], [t("rent.depositMonths"), String(x.depositMonths)],
    ...x.escalations.map((r): [string, string] => [t("drawer.range", { from: r.from, to: r.to }), `${r.percent}%`]),
  ] : [
    [t("sale.price"), m(x.price)], ...(x.deliveryOn ? [[t("sale.deliveryOn"), day(x.deliveryOn)] as [string, string]] : []),
    ...(x.cash ? [[t("sale.cash"), "✓"] as [string, string]] : [[t("sale.downPayment"), m(x.downPayment)], [t("sale.count"), String(x.count)], [t("sale.everyMonths"), String(x.everyMonths)]] as [string, string][]),
  ];
  return <dl className="kv">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

function Parties({ c }: { c: ContractDetail }) {
  const t = useTranslations("contracts");
  const line = (p: ContractParty) => [p.company, p.representative, p.register, p.nationalId, p.email].filter(Boolean).join(" · ");
  const rows = ([[t("request.first"), line(c.first)], [t("request.second"), line(c.second)]] as const).filter(([, v]) => v);
  return rows.length ? <dl className="kv">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl> : null;
}

/** «ارفع العقد» (client 29/11): Operations uploads the contract they wrote; it becomes active with its table. */
function UploadForm({ c }: { c: ContractDetail }) {
  const t = useTranslations("contracts.upload");
  const run = useAction();
  const refresh = useRefreshContracts();
  const [file, setFile] = useState<StoredFile | null>(null);
  const send = () => void run(async () => {
    await api.post(`/contracts/${c.id}/upload`, { fileId: file!.id });
    await refresh();
  }, t("done"));
  return (
    <section className="card flat attn">
      <div className="card-head"><h3><span className="ico"><Icon name="upload" /></span><span>{t("title")}<small>{t("sub")}</small></span></h3></div>
      <div className="row"><FileUpload kind="pdf" onUploaded={setFile} /><span className="spacer" /><button type="button" className="btn" disabled={!file} onClick={send}><Icon name="check" />{t("submit")}</button></div>
    </section>
  );
}

/**
 * «سجّل دفعة» (M-11 2.1 step 4): the rest of the installment by default; part of it leaves it «جزء» (2.3). A dollar
 * installment is paid in pounds at the rate typed that day (client 29/11).
 */
function PayForm({ i, currency, onClose }: { i: InstallmentRow; currency: string; onClose: () => void }) {
  const t = useTranslations("contracts.pay");
  const run = useAction();
  const refresh = useRefreshContracts();
  const left = toDecimal(fromDecimal(i.amount) - fromDecimal(i.paid));
  const [amount, setAmount] = useState(left);
  const [rate, setRate] = useState("");
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
  const usd = currency === "USD";
  // the rate as the API takes it (up to 4 places), multiplied as integers like the saved figure
  const egp = usd && /^\d+(\.\d{1,2})?$/.test(amount.trim()) && /^\d{1,6}(\.\d{1,4})?$/.test(rate.trim()) && Number(rate) > 0 ? toDecimal(atRate(fromDecimal(amount.trim()), rate.trim())) : null;
  const send = (d: FormData) => run(async () => {
    await api.post(`/contracts/installments/${i.id}/payments`, { amount: amount.trim(), paidOn: String(d.get("paidOn") ?? today), ...(usd ? { rate: rate.trim() } : {}) });
    await refresh();
    onClose();
  }, t("saved"));
  return (
    <Modal title={t("title", { date: day(i.dueOn) })} onClose={onClose}>
      <form className="grid" onSubmit={onFormSubmit(send)}>
        <Field label={t("amountLeft", { left: moneyIn(left, currency) })} req><MoneyInput name="amount" value={amount} onChange={setAmount} required /></Field>
        <Field label={t("paidOn")} req><DateInput name="paidOn" defaultValue={today} max={today} required /></Field>
        {usd && <Field label={t("rate")} req><input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} required pattern="\d{1,6}(\.\d{1,4})?" /></Field>}
        {usd && <p className="hint wide">{t("inPounds", { amount: egp ? money(egp) : "—" })}</p>}
        <div className="row end wide"><button type="button" className="btn ghost" onClick={onClose}>{t("cancel")}</button><button className="btn">{t("submit")}</button></div>
      </form>
    </Modal>
  );
}
