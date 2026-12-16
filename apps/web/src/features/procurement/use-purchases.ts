"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ProcurementOverview, PurchaseStatusKey, PurchasesView, PurchaseView, Settings } from "@places/contracts";
import { activeValues } from "@places/contracts";
import { api } from "@/lib/api";

export interface PurchaseFilter { status?: string; accountId?: string; group?: string; vendor?: string; from?: string; to?: string }

/** The toolbar's filters as a query string (the export sends the same). */
export const filterQuery = (f: PurchaseFilter) => new URLSearchParams(Object.fromEntries(Object.entries(f).filter(([, v]) => v)));
/** `enabled`: the requests' table is open for him (client 16/12) */
export const usePurchases = (f: PurchaseFilter, page: number, enabled = true) => {
  const qs = new URLSearchParams({ page: String(page), pageSize: "50", ...Object.fromEntries(filterQuery(f)) });
  return useQuery({ queryKey: ["procurement", "list", f, page], queryFn: () => api.get<PurchasesView>(`/procurement/purchases?${qs}`), enabled });
};
export const usePurchase = (id: string | null) => useQuery({ queryKey: ["procurement", "one", id], queryFn: () => api.get<PurchaseView>(`/procurement/purchases/${id}`), enabled: !!id });
export const useOverview = () => useQuery({ queryKey: ["procurement", "overview"], queryFn: () => api.get<ProcurementOverview>("/procurement/overview") });
/** «لستة الموردين من الإعدادات» (M-13 lists): the active ones. */
/** `withOff`: a filter also lists the vendors switched off since, their old purchases still filter by them (M-13 3.3). */
export const useVendors = (withOff = false) => useQuery({ queryKey: ["settings"], queryFn: () => api.get<Settings>("/settings"), select: (s) => (withOff ? s.vendors.map((v) => v.value) : activeValues(s.vendors)) });

export const useRefreshProcurement = () => {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ["procurement"] });
};

/** demo LV / SL: the chip tone of each status; its label is `procurement.status.<status>` in the messages. */
export const STATUS: Record<PurchaseStatusKey, "ok" | "warn" | "bad" | "info"> = {
  Pending: "warn", Approved: "info", Rejected: "bad", Settled: "warn", Posted: "ok",
};

/** Opens an attachment through the request's own access check (a 5-minute link). */
export const openFile = async (purchaseId: string, fileId: string) => {
  const { url } = await api.get<{ url: string }>(`/procurement/purchases/${purchaseId}/files/${fileId}`);
  window.open(url, "_blank", "noopener");
};
