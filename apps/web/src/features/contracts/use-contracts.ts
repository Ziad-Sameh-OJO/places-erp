"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { CollectionReport, ContractCalendar, ContractDetail, ContractRow, ContractSummary, Paged } from "@places/contracts";
import type { InstallmentState } from "@places/domain";
import { api } from "@/lib/api";
import { serverText } from "@/lib/server-text";

/** `status` "Requested": the «طلبات العقود» queue (client 29/11). */
export const useContracts = (q: string, ending: boolean, page: number, status?: string) => {
  const qs = new URLSearchParams({ page: String(page), pageSize: "50", ...(q ? { q } : {}), ...(ending ? { ending: "true" } : {}), ...(status ? { status } : {}) });
  return useQuery({ queryKey: ["contracts", "list", q, ending, page, status], queryFn: () => api.get<Paged<ContractRow>>(`/contracts?${qs}`) });
};
export const useContract = (id: string | null) => useQuery({ queryKey: ["contracts", "one", id], queryFn: () => api.get<ContractDetail>(`/contracts/${id}`), enabled: !!id });
export const useSummary = (enabled = true) => useQuery({ queryKey: ["contracts", "summary"], queryFn: () => api.get<ContractSummary>("/contracts/summary"), enabled });
export const useCalendar = (month: string) => useQuery({ queryKey: ["contracts", "calendar", month], queryFn: () => api.get<ContractCalendar>(`/contracts/calendar?month=${month}`) });
/** `base` "/finance/collections": the same report under «المالية» (client 17/12), behind finance's permission. */
export const useCollections = (month: string, base = "/contracts/collections") => useQuery({ queryKey: ["contracts", "collections", base, month], queryFn: () => api.get<CollectionReport>(`${base}?month=${month}`) });

export const useRefreshContracts = () => {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ["contracts"] });
};

/** The demo's chip tones for an installment: اتدفع · جزء · متأخر · لسه (the words are `contracts.installment.<state>`). */
export const INSTALLMENT_TONE: Record<InstallmentState, "ok" | "warn" | "bad" | ""> = { paid: "ok", partial: "warn", late: "bad", due: "" };

/**
 * The status chip as the demo shows it: «قرّب يخلص» (`endingSoon`, already in the reader's language) for an active
 * contract with 90 days or less left; a request «طلب جديد» (`requested`, client 29/11) until Operations uploads it.
 */
export const statusChip = (c: ContractRow, endingSoon: string, requested: string): ["ok" | "warn" | "info" | "", string] =>
  c.status === "Requested" ? ["info", requested] : c.status === "Active" ? (c.endingSoon ? ["warn", endingSoon] : ["ok", "Active"]) : ["", serverText(c.status)];

export const openContractFile = async (id: string, attachment?: string) => {
  const { url } = await api.get<{ url: string }>(attachment ? `/contracts/${id}/attachments/${attachment}` : `/contracts/${id}/file`);
  window.open(url, "_blank", "noopener");
};
