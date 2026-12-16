"use client";
import { useMemo } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { accountWithParents, parentsByCode } from "@places/domain";
import type { AccruedView, CommissionPerson, CommissionStatement, CommissionVoucher, AccountLedger, AccountNode, BillsView, BudgetView, CashView, IncomeView, PayrollView, ChartView, EntryView, JournalView, MoveView, MovesView } from "@places/contracts";
import { api } from "@/lib/api";
import { periodParams } from "@/components/period-picker";
import { serverText } from "@/lib/server-text";

/** M-07 · the chart with live balances (9.1). */
export const useChart = () => useQuery({ queryKey: ["finance", "chart"], queryFn: () => api.get<ChartView>("/finance/accounts") });
/** Client 2/12: an account with its parents, codes kept («21103 عمولة مبيعات مستحقة › 2110301 عبدالله سليم»), from the chart; `keep` = how many parents (1 in a picker, to fit a phone). */
export function useAccountLabel(keep = 2) {
  const roots = useChart().data?.roots;
  const parents = useMemo(() => parentsByCode(roots ?? [], keep), [roots, keep]);
  return (a: { code: string; name: string }) => accountWithParents(a, parents, serverText);
}
/** One account's movements, while its ledger is open; `range` = only a period's (the income statement's drill-down). */
export interface LedgerRange { from: string; to: string | null }
export function useLedger(id: string | null, range?: LedgerRange) {
  const qs = range ? `?from=${range.from}${range.to ? `&to=${range.to}` : ""}` : "";
  return useQuery({ queryKey: ["finance", "ledger", id, qs], queryFn: () => api.get<AccountLedger>(`/finance/accounts/${id}/ledger${qs}`), enabled: !!id });
}

export interface JournalQuery { from?: string; to?: string; q?: string; auto?: string; unreviewed?: string }
export function useJournal(f: JournalQuery, page: number, pageSize: number) {
  const p = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  for (const [k, v] of Object.entries(f)) if (v) p.set(k, v);
  const qs = p.toString();
  return useQuery({ queryKey: ["finance", "journal", qs], queryFn: () => api.get<JournalView>(`/finance/journal?${qs}`), placeholderData: keepPreviousData });
}
export const useEntry = (id: string | null) => useQuery({ queryKey: ["finance", "entry", id], queryFn: () => api.get<EntryView>(`/finance/journal/${id}`), enabled: !!id });

/** After any posting: the tree, the ledgers and the journal all move together. */
export function useRefreshFinance() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ["finance"] });
}

/** Every account in the tree, depth-first, with its path («الأصول ← الاصول المتداولة ← …»). */
export function flatten(nodes: AccountNode[], path: string[] = []): { node: AccountNode; path: string[]; leaf: boolean }[] {
  return nodes.flatMap((n) => [{ node: n, path: [...path, n.name], leaf: !n.children.length }, ...flatten(n.children, [...path, n.name])]);
}

/** Codes the system keeps (retained earnings, the year's result): no sub-accounts, no manual lines. */
export const SYSTEM_CODES = new Set(["33", "34"]);

/* ---- 9.2 · 9.3 · 9.11 ---- */
/** «المصروفات المستحقة» (client 2/12): 211 today, by sub-account. */
export const useAccrued = () => useQuery({ queryKey: ["finance", "accrued"], queryFn: () => api.get<AccruedView>("/finance/accrued") });
export const useCash = () => useQuery({ queryKey: ["finance", "cash"], queryFn: () => api.get<CashView>("/finance/cash") });
export function useMoves(accountId: string, page: number, pageSize = 20) {
  const qs = new URLSearchParams({ page: String(page), pageSize: String(pageSize), ...(accountId ? { accountId } : {}) }).toString();
  return useQuery({ queryKey: ["finance", "moves", qs], queryFn: () => api.get<MovesView>(`/finance/moves?${qs}`), placeholderData: keepPreviousData });
}
export const useMove = (id: string | null) => useQuery({ queryKey: ["finance", "move", id], queryFn: () => api.get<MoveView>(`/finance/moves/${id}`), enabled: !!id });
export const useBudget = (enabled = true) => useQuery({ queryKey: ["finance", "budget"], queryFn: () => api.get<BudgetView>("/finance/budget"), enabled });

export type MoveKind = "pay" | "receive" | "transfer" | "advance" | "custody" | "settle" | "payroll" | "commission" | "reward";
/** The demo's KIND: the chip tone; the label is `finance.kind.<kind>` in the messages. */
export const KIND: Record<MoveKind, "bad" | "ok" | "info" | "warn" | ""> = {
  payroll: "bad", commission: "bad", pay: "bad", receive: "ok", transfer: "info", advance: "warn", custody: "warn", settle: "", reward: "bad",
};
export const useBills = (enabled = true) => useQuery({ queryKey: ["finance", "bills"], queryFn: () => api.get<BillsView>("/finance/bills"), enabled });
/** `period` (14.12): "2025-Q4" = that quarter's movement, instead of the month / the year. */
export const useIncome = (range: "month" | "year", period = "") => useQuery({ queryKey: ["finance", "income", range, period], queryFn: () => api.get<IncomeView>(`/finance/statements/income?range=${range}${period ? `&${periodParams(period)}` : ""}`) });
export const usePayroll = () => useQuery({ queryKey: ["finance", "payroll"], queryFn: () => api.get<PayrollView>("/finance/payroll") });
/* ---- 9.15 ---- */
export const useCommissionPeople = () => useQuery({ queryKey: ["finance", "commissions"], queryFn: () => api.get<CommissionPerson[]>("/finance/commissions") });
export const useCommission = (employeeId: string) => useQuery({ queryKey: ["finance", "commissions", employeeId], queryFn: () => api.get<CommissionStatement>(`/finance/commissions/${employeeId}`) });
/** Client 2/12: a «صرف عمولة» voucher's basis (the deal or the TL's months it paid on). */
export const useCommissionVoucher = (moveId: string | null) => useQuery({ queryKey: ["finance", "commission-voucher", moveId], queryFn: () => api.get<CommissionVoucher>(`/finance/commissions/vouchers/${moveId}`), enabled: !!moveId });
