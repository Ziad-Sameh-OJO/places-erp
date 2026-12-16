"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import type { CustodyBox, PurchaseView, StoredFile } from "@places/contracts";
import { fromDecimal, settlesPurchases, toDecimal } from "@places/domain";
import { Chip, Empty, Field, Icon, Note, onFormSubmit, useAction, useToast, MoneyInput } from "@/components/ui";
import { Drawer, Stepper } from "@/components/blocks";
import { api } from "@/lib/api";
import { only } from "../finance/field-lock";
import { useFields, useMe } from "@/lib/me";
import { ago, day } from "@/lib/format";
import { money } from "../finance/money";
import { serverText } from "@/lib/server-text";
import { STATUS, openFile, usePurchase, useRefreshProcurement } from "./use-purchases";
import { Attachments } from "./purchase-form";
import { useRecent } from "@/lib/quick";

/** Each status's place on the stepper (Pending · Approved · settled · posted). */
const STAGE: Record<PurchaseView["status"], number> = { Pending: 0, Rejected: 0, Approved: 1, Settled: 2, Posted: 3 };

/** The demo's request drawer: the stepper, the budget warning, the details, then the approver's or the buyer's form. */
export function PurchaseDrawer({ id, cash, onClose }: { id: string; cash: CustodyBox[]; onClose: () => void }) {
  const t = useTranslations("procurement");
  const { can, part, me } = useMe();
  const q = usePurchase(id);
  const run = useAction();
  const fields = useFields("procurement");
  const p = q.data;
  useRecent("purchase", id, p?.item); // 0.14
  if (!p) return <Drawer title={q.error ? t("drawer.notFound") : t("common.loading")} onClose={onClose}><Empty text={q.error?.message ?? t("common.loading")} icon="clock" /></Drawer>;
  const stages = ["Pending", "Approved", t("drawer.stageSettled"), t("drawer.stagePosted")];
  // M-09: a hidden amount / line comes blank, and its rows are left out
  const left = !p.budgetLeft || !p.amount ? null : fromDecimal(p.budgetLeft) - (p.status === "Posted" ? 0 : fromDecimal(p.amount));
  const kv: [string, React.ReactNode][] = [
    [t("form.item"), p.item],
    ...(fields.shows("amount") ? [[t("common.amount"), money(p.amount)] as [string, string]] : []),
    ...(fields.shows("account") ? [[t("common.line"), `${p.account.code} · ${serverText(p.account.name)}`] as [string, string]] : []),
    ...(fields.shows("vendor") ? [[t("common.vendor"), p.vendor || "—"] as [string, string]] : []),
    [t("drawer.attachments"), p.attachments.length ? <span key="f">{p.attachments.map((f) => <button key={f.id} type="button" className="btn ghost sm" onClick={() => void run(() => openFile(p.id, f.id))}><Icon name="file" />{f.name}</button>)}</span> : "—"],
    [t("drawer.approver"), p.decidedBy ?? "—"], [t("drawer.paidFrom"), p.paidFrom ? serverText(p.paidFrom.name) : "—"], [t("drawer.requested"), `${ago(p.createdAt)} · ${p.createdBy.name}`],
    ...(left !== null ? [[t("drawer.budgetAfter"), money(toDecimal(left))] as [string, string]] : []),
  ];
  return (
    <Drawer title={p.item} sub={t("drawer.sub", { no: p.no })} chips={<Chip tone={STATUS[p.status]}>{t(`status.${p.status}`)}</Chip>} onClose={onClose}>
      <Stepper stages={stages} current={stages[STAGE[p.status]]!} done={p.status === "Posted"} />
      {p.overBudget && <Note kind="warn"><b>{t("drawer.warning")}</b> {t("drawer.overBudget", { line: serverText(p.account.name), left: money(p.budgetLeft) })}</Note>}
      {p.status === "Pending" && Number(p.amount) > 50_000 && <Note>{t("drawer.bigAmount")}</Note>}
      {p.rejectReason && fields.shows("rejectReason") && <Note kind="warn">{t("drawer.rejectReason", { reason: p.rejectReason })}</Note>}
      <dl className="kv">{kv.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {/* client 16/12 (Nancy): «موافقة ورفض الطلبات» and «تسوية الطلب» are parts of their own */}
      {can("procurement", "approve") && part("procurement", "btnDecide") && p.status === "Pending" && (p.blocker ? <Note kind="warn">{serverText(p.blocker)}</Note> : <Decide p={p} />)}
      {/* client 14/12: the safe is Mokhtar's to pick (the procurement role), not the approvers' */}
      {can("procurement", "edit") && part("procurement", "btnSettle") && settlesPurchases(me?.roles ?? []) && p.status === "Approved" && <Settle p={p} cash={cash} />}
      {p.status === "Approved" && !settlesPurchases(me?.roles ?? []) && <Note>{t("drawer.waitsMokhtar")}</Note>}
      {p.status === "Settled" && <Note kind="warn">{t("drawer.settledOn", { day: day(p.settledAt) })}</Note>}
      {p.status === "Posted" && <Note kind="ok">{t("drawer.postedOn", { no: p.move?.no ?? "", day: day(p.postedAt) })}</Note>}
    </Drawer>
  );
}

/** «قرارك»: رفض (بالسبب) أو موافقة. */
function Decide({ p }: { p: PurchaseView }) {
  const t = useTranslations("procurement");
  const run = useAction();
  const refresh = useRefreshProcurement();
  const [reason, setReason] = useState("");
  const fields = useFields("procurement");
  const send = (decision: "Approved" | "Rejected") => void run(async () => {
    await api.post(`/procurement/purchases/${p.id}/decision`, { decision, ...(reason.trim() ? { reason: reason.trim() } : {}) });
    await refresh();
  }, decision === "Approved" ? t("decide.approved") : t("decide.rejected"));
  return (
    <section className="card flat">
      <div className="card-head"><h3><span className="ico"><Icon name="check" /></span><span>{t("decide.title")}</span></h3></div>
      {fields.edits("rejectReason") && <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("decide.reasonPlaceholder")} aria-label={t("decide.reason")} maxLength={300} />}
      <div className="row end">
        <button type="button" className="btn danger" onClick={() => send("Rejected")}>{t("decide.reject")}</button>
        <button type="button" className="btn" onClick={() => send("Approved")}>{t("decide.approve")}</button>
      </div>
    </section>
  );
}

/** «التسوية»: which safe it was paid from (a suggestion for finance) and the amount when paying; balances don't move here. */
function Settle({ p, cash }: { p: PurchaseView; cash: CustodyBox[] }) {
  const t = useTranslations("procurement");
  const run = useAction();
  const toast = useToast();
  const refresh = useRefreshProcurement();
  const [files, setFiles] = useState<StoredFile[]>([]);
  const fields = useFields("procurement");
  const mine = cash.find((c) => /مختار/.test(c.name))?.accountId ?? ""; // the demo preselects Mokhtar's own safe (matched by its stored name)
  const send = (d: FormData) => void run(async () => {
    const r = await api.post<PurchaseView>(`/procurement/purchases/${p.id}/settle`, { paidFromId: String(d.get("paidFromId") ?? ""), ...(fields.edits("amount") ? { amount: String(d.get("amount") ?? "").trim() } : {}), attachments: files.map((f) => f.id) });
    await refresh();
    toast(r.status === "Pending" ? t("settle.backToApproval") : t("settle.sent"));
  });
  return (
    <form className="card flat grid" onSubmit={onFormSubmit(send)}>
      <div className="card-head wide"><h3><span className="ico"><Icon name="wallet" /></span><span>{t("settle.title")}<small>{t("settle.sub")}</small></span></h3></div>
      <Field label={t("settle.paidFrom")} req>
        <select name="paidFromId" required defaultValue={mine}>{cash.map((c) => <option key={c.accountId} value={c.accountId}>{serverText(c.name)}</option>)}</select>
      </Field>
      {/* M-09: without the amount it's settled at the approved one; a read-only amount is shown locked */}
      {only(fields, "amount", <Field label={t("settle.amount")}><MoneyInput name="amount" required defaultValue={Number(p.amount)} /></Field>)}
      <Field label={t("settle.moreFiles")} wide><Attachments files={files} onAdd={(f) => setFiles((x) => [...x, f])} /></Field>
      <div className="row end wide"><button className="btn">{t("settle.submit")}</button></div>
    </form>
  );
}
