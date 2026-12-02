"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import type { CashView, MoveSaved } from "@places/contracts";
import { DateInput, Field, Modal, Note, onFormSubmit, useAction, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { money } from "./money";
import { serverText } from "@/lib/server-text";
import { useFields } from "@/lib/me";
import { only } from "./field-lock";
import { useRefreshFinance, type MoveKind } from "./use-finance";

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
const AMOUNT = { inputMode: "decimal" as const, pattern: "\\d+(\\.\\d{1,2})?" };

/**
 * One form for every voucher kind (demo mvNew); the fields follow the kind. Settling a custody passes `settle` (the
 * custody's account). After saving, the voucher opens with its entry and «الأثر على شجرة الحسابات».
 */
/** A recurring bill's voucher comes filled in (9.16); the amount stays editable if the invoice differs. */
export interface MovePrefill { billId?: string; fromId?: string; accountId?: string; amount?: string; party?: string; memo?: string; note?: string }

export function MoveForm({ kind, cash, settle, prefill, onClose, onSaved }: { kind: MoveKind; cash: CashView; settle?: { accountId: string; name: string; balance: string }; prefill?: MovePrefill; onClose: () => void; onSaved: (s: MoveSaved) => void }) {
  const t = useTranslations("finance");
  const run = useAction();
  const toast = useToast();
  const refresh = useRefreshFinance();
  const [busy, setBusy] = useState(false);
  // M-09: a hidden field has no input, a read-only one is locked (the API saves it empty); no voucher without its amount
  const fields = useFields("finance");
  const safes = (name: string, label: string) => (
    <Field label={label} req>
      <select name={name} required defaultValue={(name === "fromId" && prefill?.fromId) || ""}>
        <option value="" disabled>{t("common.choose")}</option>
        {cash.accounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {serverText(a.name)} · {money(a.balance)}</option>)}
      </select>
    </Field>
  );
  const expenses = (name: string, label: string, req = true) => (
    <Field label={label} req={req}>
      <select name={name} required={req} defaultValue={(name === "accountId" && prefill?.accountId) || ""}>
        <option value="" disabled>{t("common.choose")}</option>
        {cash.expenses.map((e) => <option key={e.id} value={e.id}>{e.code} · {serverText(e.name)}{e.left != null ? ` · ${t("move.budgetLeft", { amount: money(e.left) })}` : ""}</option>)}
        {/* Q3: a payment to a client's account gives back what he has with us (a cancelled deal's cash) */}
        {kind === "pay" && name === "accountId" && cash.refunds.length > 0 && <optgroup label={t("move.refundGroup")}>
          {cash.refunds.map((r) => <option key={r.id} value={r.id}>{r.code} · {serverText(r.name)} · {t("move.refundCredit", { amount: money(r.credit) })}</option>)}
        </optgroup>}
      </select>
    </Field>
  );
  const people = (label: string) => (
    <Field label={label} req>
      <select name="partyId" required defaultValue=""><option value="" disabled>{t("common.choose")}</option>{cash.people.map((p) => <option key={p.userId} value={p.userId}>{p.name}</option>)}</select>
    </Field>
  );
  const submit = onFormSubmit(async (d) => {
    const body: Record<string, string> = { kind };
    for (const [k, v] of d.entries()) if (typeof v === "string" && v.trim()) body[k] = v.trim();
    if (settle) body.accountId = settle.accountId;
    if (!fields.edits("memo")) body.memo = "—"; // a locked memo isn't sent by the form; the API saves it empty (M-09)
    setBusy(true);
    await run(async () => {
      const r = await api.post<MoveSaved>("/finance/moves", body);
      await refresh();
      if (r.budget) toast(t("move.budgetAlert", { text: serverText(r.budget) }));
      onSaved(r);
    }, t("move.saved"));
    setBusy(false);
  });
  return (
    <Modal title={settle ? t("move.settleTitle", { name: settle.name }) : t(`kind.${kind}`)} onClose={onClose}>
      {!fields.edits("amount") ? <Note kind="warn">{serverText("«المبلغ» قراية بس عندك · مينفعش تسجّله")}</Note> : <form className="grid" onSubmit={submit}>
        {settle && <Note>{t("move.custodyNow")} <b>{money(settle.balance)}</b></Note>}
        {prefill?.note && <Note>{prefill.note}</Note>}
        {prefill?.billId && <input type="hidden" name="billId" value={prefill.billId} />}
        {kind !== "settle" && <Field label={t("common.date")} req><DateInput name="date" defaultValue={today()} max={today()} required /></Field>}
        {kind === "pay" && <>{safes("fromId", t("common.fromSafe"))}{expenses("accountId", t("move.expenseType"))}
          {only(fields, "party", <Field label={t("move.recipient")} req><input name="party" list="pp-list" required placeholder={t("move.recipientPlaceholder")} defaultValue={prefill?.party ?? ""} /><datalist id="pp-list">{cash.people.map((p) => <option key={p.userId} value={p.name} />)}</datalist></Field>)}
          {only(fields, "ref", <Field label={t("move.ref")}><input name="ref" placeholder={t("common.optional")} /></Field>)}</>}
        {kind === "receive" && <>{safes("toId", t("move.toSafe"))}
          <SourcePicker sources={cash.sources} />
          {only(fields, "party", <Field label={t("move.fromWhom")} req><input name="party" required placeholder={t("move.fromWhomPlaceholder")} /></Field>)}</>}
        {kind === "transfer" && <>{safes("fromId", t("common.from"))}{safes("toId", t("common.to"))}</>}
        {kind === "advance" && <>{safes("fromId", t("common.fromSafe"))}{people(t("common.employee"))}</>}
        {kind === "custody" && <>{safes("fromId", t("common.fromSafe"))}{people(t("move.custodyWith"))}</>}
        {kind === "settle" ? <>
          <Field label={t("move.spent")} req><input name="spent" {...AMOUNT} defaultValue="0" required /></Field>{expenses("expenseId", t("move.onLine"), false)}
          <Field label={t("move.returned")} req><input name="returned" {...AMOUNT} defaultValue="0" required /></Field>
          <Field label={t("move.returnedTo")}><select name="toId" defaultValue=""><option value="">—</option>{cash.accounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {serverText(a.name)}</option>)}</select></Field>
        </> : <Field label={t("common.amount")} req><input name="amount" {...AMOUNT} required defaultValue={prefill?.amount ?? ""} /></Field>}
        {only(fields, "memo", <Field label={t("common.memo")} req wide><input name="memo" required minLength={2} defaultValue={prefill?.memo ?? ""} placeholder={kind === "settle" ? t("move.settleMemoPlaceholder") : t("move.memoPlaceholder")} /></Field>)}
        <div className="row end wide"><button type="button" className="btn ghost" onClick={onClose}>{t("common.cancel")}</button><button className="btn" disabled={busy}>{busy ? t("common.saving") : settle ? t("move.saveSettle") : t("common.record")}</button></div>
      </form>}
    </Modal>
  );
}

/** «إذن توريد خزنة» (client 2/12): the source is any account of the chart — the main account first, then its sub-account. */
function SourcePicker({ sources }: { sources: CashView["sources"] }) {
  const t = useTranslations("finance");
  const [main, setMain] = useState("");
  const mains = [...new Map(sources.filter((s) => s.parent).map((s) => [s.parent!.id, s.parent!])).values()].sort((a, b) => a.code.localeCompare(b.code));
  const subs = sources.filter((s) => s.parent?.id === main).sort((a, b) => a.code.localeCompare(b.code));
  return (
    <>
      <Field label={t("move.sourceMain")} req>
        <select required value={main} onChange={(e) => setMain(e.target.value)}>
          <option value="" disabled>{t("common.choose")}</option>
          {mains.map((m) => <option key={m.id} value={m.id}>{m.code} · {serverText(m.name)}</option>)}
        </select>
      </Field>
      <Field label={t("move.sourceSub")} req>
        <select name="accountId" required defaultValue="" key={main} disabled={!main}>
          <option value="" disabled>{t("common.choose")}</option>
          {subs.map((a) => <option key={a.id} value={a.id}>{a.code} · {serverText(a.name)}</option>)}
        </select>
      </Field>
    </>
  );
}
