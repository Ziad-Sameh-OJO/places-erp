"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import type { AccountNode } from "@places/contracts";
import { Empty, Icon, Note, useAction, useConfirm } from "@/components/ui";
import { api } from "@/lib/api";
import { useMe } from "@/lib/me";
import { money, short } from "./money";
import { serverText } from "@/lib/server-text";
import { SYSTEM_CODES, useChart, useRefreshFinance } from "./use-finance";
import { AccountForm } from "./account-form";
import { LedgerModal } from "./ledger-modal";
import { OpeningForm } from "./opening-form";
import { useSafeBalance } from "./safe-balance";

/**
 * M-07 · شجرة الحسابات (demo finance.js «tree»): every account with its code, nature and live balance, a parent = the
 * sum of its children, «+ حساب فرعي» inside every account, and a leaf opens its ledger.
 */
export function ChartTree() {
  const t = useTranslations("finance");
  const safe = useSafeBalance(); // client 2/12: «خزنة الدولار» in dollars
  const { can, part } = useMe();
  const chart = useChart();
  const [adding, setAdding] = useState<string | null | undefined>(undefined); // undefined = closed, null = no parent picked
  const [ledger, setLedger] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const run = useAction();
  const ask = useConfirm();
  const refresh = useRefreshFinance();
  // client 16/12 (Nancy): «إضافة ومسح الحسابات» and «الافتتاحي» (under «حركات الخزنة») are parts of their own; removing
  // rides on «edit», so it goes only when a rule closed the part for someone who has «create» (the API says the same)
  const canAdd = can("finance", "create") && part("finance", "btnAccounts"), canOpen = can("finance", "create") && part("finance", "btnMoves");
  const canEdit = can("finance", "edit") && (!can("finance", "create") || part("finance", "btnAccounts"));
  if (chart.isPending) return <Empty text={t("common.loading")} icon="clock" />;
  if (!chart.data) return <Empty text={t("tree.loadFailed")} />;
  const { roots, check } = chart.data;

  const remove = async (n: AccountNode) => (await ask({ verb: "delete", what: n.code })) && run(async () => { await api.del(`/finance/accounts/${n.id}`); await refresh(); }, t("tree.removed", { code: n.code }));
  const node = (n: AccountNode, depth: number) => n.children.length ? (
    <details key={n.id} open={depth < 2}>
      <summary><b className="mono">{n.code}</b> <b>{serverText(n.name)}</b><span className="spacer" /><span className="hint">{n.nature === "dr" ? t("common.debit") : t("common.credit")}</span><b className="num">{money(n.balance)}</b></summary>
      <div className="kids">
        {n.children.map((k) => node(k, depth + 1))}
        {canAdd && !SYSTEM_CODES.has(n.code) && <button className="btn ghost sm add-sub" onClick={() => setAdding(n.id)}><Icon name="plus" />{t("tree.addSub", { name: serverText(n.name) })}</button>}
      </div>
    </details>
  ) : (
    <div key={n.id} className="kid click" onClick={() => setLedger(n.id)}>
      <span className="mono">{n.code}</span><span className="spacer">{serverText(n.name)}{!n.fixed && <span className="hint"> · {t("tree.newTag")}</span>}</span>{safe.node(n)}
      {/* a leaf takes sub-accounts too (e.g. suppliers under «الموردين»): its movements go to «(عام)» */}
      {canAdd && !SYSTEM_CODES.has(n.code) && <button className="icon-btn sm" aria-label={t("tree.addSub", { name: serverText(n.name) })} title={t("tree.addSub", { name: serverText(n.name) })} onClick={(e) => { e.stopPropagation(); setAdding(n.id); }}><Icon name="plus" /></button>}
      {n.removable && canEdit && <button className="icon-btn sm" aria-label={t("tree.remove")} onClick={(e) => { e.stopPropagation(); void remove(n); }}><Icon name="x" /></button>}
    </div>
  );

  return (
    <>
      {(canAdd || canOpen) && (
        <div className="row">
          {canAdd && <button className="btn" onClick={() => setAdding(null)}><Icon name="plus" />{t("accountForm.title")}</button>}
          <span className="spacer" />
          {canOpen && <button className="btn ghost" onClick={() => setOpening(true)}><Icon name="layers" />{t("opening.title")}</button>}
        </div>
      )}
      <Note kind={check.balanced ? "ok" : "warn"}>
        {t("tree.note")}
        {" "}{t("tree.check", { assets: short(check.assets), liabilities: short(check.liabilities), equity: short(check.equity) })} {check.balanced ? "✓" : t("common.hasDiff")}
      </Note>
      <div className="tree coa">{roots.map((r) => node(r, 0))}</div>
      {adding !== undefined && <AccountForm roots={roots} parentId={adding} onClose={() => setAdding(undefined)} />}
      {ledger && <LedgerModal id={ledger} onClose={() => setLedger(null)} />}
      {opening && <OpeningForm roots={roots} onClose={() => setOpening(false)} />}
    </>
  );
}
