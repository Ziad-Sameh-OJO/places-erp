"use client";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ClientFile, ClientList, ClientMergeRow, ClientSummary } from "@places/contracts";
import { api } from "@/lib/api";

/** The toolbar: the search and the demo's «الكل · عملاء · ملاك». Empty = not filtered. */
export interface ClientQuery { q?: string; kind?: "client" | "owner" | undefined; stale?: "true" | undefined; status?: "active" | "inactive" | undefined }

/** The toolbar as a query string (the list's and the export's). */
export function filterQuery(f: ClientQuery) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v) p.set(k, v);
  return p;
}

/** `enabled`: false when neither side's list is open for him (client 16/12) — the API would refuse it. */
export function useClients(f: ClientQuery, page: number, pageSize: number, enabled = true) {
  const p = filterQuery(f);
  p.set("page", String(page));
  p.set("pageSize", String(pageSize));
  const qs = p.toString();
  return useQuery({ queryKey: ["clients", qs], queryFn: () => api.get<ClientList>(`/clients?${qs}`), placeholderData: keepPreviousData, enabled });
}

export const useClientSummary = () => useQuery({ queryKey: ["clients", "summary"], queryFn: () => api.get<ClientSummary>("/clients/summary") });
/** The merges waiting for Operations (M-10 2.2): only asked for by people who may decide. */
export const useMerges = (enabled: boolean) => useQuery({ queryKey: ["clients", "merges"], queryFn: () => api.get<ClientMergeRow[]>("/clients/merges"), enabled });
/** One file, for its drawer (only while one is open). */
export const useClient = (id: string | null) => useQuery({ queryKey: ["client", id], queryFn: () => api.get<ClientFile>(`/clients/${id}`), retry: false, enabled: !!id });
