"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import type { PayrollRowView } from "@places/contracts";
import type { PayrollField } from "@places/domain";
import { DateInput, Card, Chip, Empty, Field, Icon, Modal, Note, Table, onFormSubmit, useAction, MoneyInput } from "@/components/ui";
import { KpiTile } from "@/components/blocks";
import { api } from "@/lib/api";
import { useMe } from "@/lib/me";
import { money } from "./money";
import { serverText } from "@/lib/server-text";
import { useAccountLabel, useCash, usePayroll, useRefreshFinance } from "./use-finance";
import { VoucherById } from "./voucher";
import { LedgerModal } from "./ledger-modal";
import { TlYearEndCard } from "./tl-year-end";
import { Rewards } from "./rewards";
import { OpsBonus } from "./ops-bonus";
import { Commissions } from "./commissions";
import { FinanceInsurance } from "./insurance";

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });

/**
 * M-07 · «المرتبات» (9.14 + 9.3's advance deduction; demo payroll() / payRunNew): everyone at once — salary −
 * attendance deduction − the advance deduction the accountant chose = net — as one voucher with one entry.
 */
export function Payroll() {
  const t = useTranslations("finance");
  const { can, part } = useMe();
  const q = usePayroll(), cash = useCash();
  const acct = useAccountLabel(1); // client 2/12: the safe / bank under its parent
  const run = useAction();
  const saveRow = useAction({ queue: true }); // each employee's advance and the pay day save even when typed one after another
  const refresh = useRefreshFinance();
  const [paying, setPaying] = useState(false);
  const [voucher, setVoucher] = useState<string | null>(null);
  const [ledger, setLedger] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ r: PayrollRowView; f: PayrollField } | null>(null);
  if (!q.data || !cash.data) return <Empty text={t("common.loading")} icon="clock" />;
  // client 16/12 (Nancy): «تشغيل المرتبات…» and «تعديل … المرتبات» are parts of their own (the API says the same)
  const p = q.data, canPost = can("finance", "create") && part("finance", "btnPayroll"), canEdit = can("finance", "edit") && part("finance", "btnEdit");
  const label = serverText(p.label);
  const people = { count: p.totals.people, n: String(p.totals.people) };
  const plan = (r: PayrollRowView, v: string) => saveRow(async () => { await api.put(`/finance/payroll/advances/${r.userId}`, { amount: v || "0" }); await refresh(); }, t("payroll.planned", { name: r.name, amount: money(v || "0") }));
  // client 2/12: once HR approved and before paying, the accountant edits any figure (with a reason); edited ones are marked
  const editable = canEdit && p.deductionsApproved && !p.run;
  const fieldName: Record<PayrollField, string> = { deductions: t("payroll.deductions"), late: t("payroll.late"), kpi: t("payroll.kpi"), insurance: t("insurance.column"), manual: t("payroll.manual") };
  const signed = (v: string) => (Number(v) > 0 ? `+${money(v)}` : `−${money(v.replace("-", ""))}`);
  const cell = (r: PayrollRowView, f: PayrollField, v: string | null, off: boolean) => {
    const e = r.edits[f];
    const text = v === null || !Number(v) ? "—" : off ? `−${money(v)}` : signed(v);
    const shown = e ? <span title={t("payroll.edited", { original: money(e.original), by: e.by, reason: e.reason })}><Chip tone="warn">{text}</Chip></span> : text;
    return editable ? <a key={f} className="click" aria-label={t("payroll.editOf", { field: fieldName[f], name: r.name })} onClick={() => setEdit({ r, f })}>{shown}</a> : <span key={f}>{shown}</span>;
  };
  const adjust = onFormSubmit(async (d) => run(async () => {
    await api.put(`/finance/payroll/adjust/${edit!.r.userId}/${edit!.f}`, { value: String(d.get("value") ?? "").trim(), reason: d.get("reason") });
    await refresh(); setEdit(null);
  }, t("payroll.adjusted")));
  const current = (r: PayrollRowView, f: PayrollField) => (f === "late" ? r.late ?? "0.00" : r[f]);
  const pay = onFormSubmit(async (d) => run(async () => {
    const r = await api.post<{ move: { id: string } }>("/finance/payroll/run", { fromId: d.get("fromId"), date: d.get("date") });
    await refresh(); setPaying(false); setVoucher(r.move.id);
  }, t("payroll.paid")));
  return (
    <>
      {p.run ? (
        <Note kind="ok"><b>{t("payroll.paidTitle", { label })}</b> · {p.run.at.slice(0, 10)} · {t("payroll.paidFrom", { amount: money(p.run.net), from: serverText(p.run.from) })} · <a className="mono click" onClick={() => setVoucher(p.run!.move.id)}>{p.run.move.no}</a></Note>
      ) : (
        <Card title={t("payroll.notPaidTitle", { label })} icon="wallet" className="attn" sub={t("payroll.notPaidSub")}
          extra={<Chip tone={p.due ? "warn" : ""}>{p.due ? t("payroll.dueNow") : t("payroll.dueOn", { day: String(p.payDay) })}</Chip>}>
          <div className="row">
            {canPost && p.rows.length > 0 && <button className="btn" onClick={() => setPaying(true)}><Icon name="wallet" />{t("payroll.payAll", { amount: money(p.totals.net) })}</button>}
            <span className="spacer" />
            <label className="row hint">{t("payroll.payDayLead")}
              <input type="number" min={1} max={28} defaultValue={p.payDay} disabled={!canEdit} style={{ maxWidth: 70 }} aria-label={t("payroll.payDay")}
                onBlur={(e) => { const v = Number(e.target.value); if (v !== p.payDay && v >= 1 && v <= 28) void saveRow(async () => { await api.patch("/finance/payroll/day", { day: v }); await refresh(); }, t("common.saved")); }} /> {t("payroll.payDayTail")}</label>
          </div>
        </Card>
      )}
      <div className="kpis">
        <KpiTile label={t("payroll.salaries")} value={money(p.totals.salary)} sub={t("payroll.salariesSub", people)} icon="id" />
        <KpiTile label={t("payroll.attendance")} value={money(p.totals.attendance)} sub={t("payroll.attendanceSub")} icon="clock" tone="bad" />
        <KpiTile label={t("payroll.advances")} value={money(p.totals.advance)} sub={t("payroll.advancesSub")} icon="users" />
        <KpiTile label={t("payroll.netTotal")} value={money(p.totals.net)} sub={t("payroll.netTotalSub")} icon="wallet" />
      </div>
      {!p.rows.length ? <Note kind="warn">{t("payroll.empty")}</Note> : (
        <Table head={[t("common.employee"), t("payroll.salary"), t("payroll.deductions"), t("payroll.late"), t("payroll.kpi"), t("insurance.column"), t("payroll.owesAdvance"), t("payroll.advanceThisMonth"), t("payroll.manual"), t("payroll.net"), t("payroll.payMethod")]}
          rows={p.rows.map((r) => [
            <span key="n"><b>{serverText(r.name)}</b><span className="sub">{r.line === "sales" ? t("payroll.lineSales") : t("payroll.lineAdmin")}</span></span>, money(r.salary),
            cell(r, "deductions", r.deductions, true), cell(r, "late", r.late, true), cell(r, "kpi", r.kpi, false), cell(r, "insurance", r.insurance, true),
            Number(r.advanceLeft) ? <a key="l" className="click" onClick={() => setLedger(r.advanceAccountId)}>{money(r.advanceLeft)}</a> : "—",
            Number(r.advanceLeft) && canPost && !p.run
              ? <MoneyInput key={`a${r.advance}`} style={{ width: 100 }} defaultValue={r.advance} aria-label={t("payroll.advanceOf", { name: r.name })}
                  onBlur={(v) => { if (v !== r.advance && /^\d+(\.\d{1,2})?$/.test(v)) void plan(r, v); }} />
              : Number(r.advance) ? `−${money(r.advance)}` : "—",
            cell(r, "manual", r.manual, false),
            <b key="net">{money(r.net)}</b>,
            r.payMethod ? serverText(r.payMethod) : "—",
          ])} />
      )}
      {p.byMethod.length > 0 && <Note><b>{t("payroll.byMethod")}:</b> {p.byMethod.map((m, i) => <span key={m.method}>{i > 0 && " · "}<bdi>{m.method ? serverText(m.method) : t("payroll.noMethod")}</bdi>: <bdi>{money(m.net)}</bdi></span>)}</Note>}
      <Note kind={p.deductionsApproved ? "ok" : "warn"}>{p.deductionsApproved ? t("payroll.deductionsApproved") : t("payroll.deductionsPending")}</Note>
      <FinanceInsurance />
      <Note>{t("payroll.commissionsNote")}</Note>
      <Commissions />
      <TlYearEndCard />
      <OpsBonus />
      <Rewards />
      {paying && (
        <Modal title={t("payroll.payTitle", { label })} onClose={() => setPaying(false)}>
          <form className="grid" onSubmit={pay}>
            <Note>{t("payroll.payNote")}</Note>
            <div className="wide"><Table head={[t("journal.total"), t("payroll.salary"), t("payroll.attendance"), t("insurance.column"), t("payroll.advance"), t("payroll.netShort")]}
              rows={[[t("payroll.employees", people), money(p.totals.salary), money(p.totals.attendance), money(p.totals.insurance), money(p.totals.advance), <b key="n">{money(p.totals.net)}</b>]]} /></div>
            <Field label={t("common.paidFrom")} req><select name="fromId" required defaultValue=""><option value="" disabled>{t("common.choose")}</option>{cash.data.accounts.map((a) => <option key={a.id} value={a.id}>{acct(a)} · {money(a.balance)}</option>)}</select></Field>
            <Field label={t("common.payDate")} req><DateInput name="date" defaultValue={today()} max={today()} required /></Field>
            <div className="row end wide"><button type="button" className="btn ghost" onClick={() => setPaying(false)}>{t("common.cancel")}</button><button className="btn"><Icon name="check" />{t("commissions.payAmount", { amount: money(p.totals.net) })}</button></div>
          </form>
        </Modal>
      )}
      {edit && (
        <Modal title={t("payroll.editTitle", { field: fieldName[edit.f], name: edit.r.name })} onClose={() => setEdit(null)}>
          <form className="grid" onSubmit={adjust}>
            <Note>{t("payroll.editNote", { original: money(edit.r.edits[edit.f]?.original ?? current(edit.r, edit.f)) })}{edit.f === "manual" || edit.f === "kpi" ? ` ${t("payroll.manualNote")}` : ""}</Note>
            <Field label={t("payroll.value")} req><input name="value" inputMode="decimal" pattern={edit.f === "manual" || edit.f === "kpi" ? "-?\\d+(\\.\\d{1,2})?" : "\\d+(\\.\\d{1,2})?"} defaultValue={current(edit.r, edit.f)} required autoFocus /></Field>
            <Field label={t("payroll.reason")} req wide><textarea name="reason" required minLength={2} maxLength={300} defaultValue={edit.r.edits[edit.f]?.reason ?? ""} /></Field>
            <div className="row end wide"><button type="button" className="btn ghost" onClick={() => setEdit(null)}>{t("common.cancel")}</button><button className="btn"><Icon name="check" />{t("common.save")}</button></div>
          </form>
        </Modal>
      )}
      {voucher && <VoucherById id={voucher} onClose={() => setVoucher(null)} />}
      {ledger && <LedgerModal id={ledger} onClose={() => setLedger(null)} />}
    </>
  );
}
