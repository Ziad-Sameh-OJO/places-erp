"use client";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import type { LeadBoard, LeadKind, LeadOptions, LeadRow, LeadSummary, LeadTabCounts, MyCalls, Paged, Settings } from "@places/contracts";
import { api } from "@/lib/api";
import { periodParams } from "@/components/period-picker";
import { type LeadQuery, toParams } from "./filters";

/** The leads in the caller's scope matching the filters (the API applies the scope). Off when every list tab is closed for him. */
export function useLeads(f: LeadQuery, page: number, pageSize: number, enabled = true) {
  const qs = toParams(f, page, pageSize).toString();
  return useQuery({ queryKey: ["leads", qs], queryFn: () => api.get<Paged<LeadRow>>(`/leads?${qs}`), placeholderData: keepPreviousData, enabled });
}

/** The Kanban: every lane's real count and its newest cards, under the same filters. */
export function useLeadBoard(f: LeadQuery, enabled: boolean) {
  const qs = toParams(f, 1, 1).toString();
  return useQuery({ queryKey: ["leads", "board", qs], queryFn: () => api.get<LeadBoard>(`/leads/board?${qs}`), placeholderData: keepPreviousData, enabled });
}

/** The calls goal above the list; off when that block is closed for him (client 16/12). */
export const useMyCalls = (enabled = true) => useQuery({ queryKey: ["my-calls"], queryFn: () => api.get<MyCalls>("/leads/calls/mine"), enabled });

/** `period` (14.12): "2025-Q4" counts the leads that came in that quarter. */
export const useLeadSummary = (kind: LeadKind, period = "", channel?: string) => useQuery({
  queryKey: ["leads-summary", kind, period, channel ?? ""],
  queryFn: () => api.get<LeadSummary>(`/leads/summary?kind=${kind}${period ? `&${periodParams(period)}` : ""}${channel ? `&channel=${encodeURIComponent(channel)}` : ""}`),
});

/** «الليدز» / «البروكرز» counts under the same filters (1.28). */
export function useTabCounts(f: LeadQuery, enabled = true) {
  const qs = toParams({ ...f, kind: undefined }, 1, 1).toString();
  return useQuery({ queryKey: ["leads", "tabs", qs], queryFn: () => api.get<LeadTabCounts>(`/leads/tabs?${qs}`), placeholderData: keepPreviousData, enabled });
}
export const useLeadOptions = () => useQuery({ queryKey: ["leads-options"], queryFn: () => api.get<LeadOptions>("/leads/options"), staleTime: 60_000 });
/** Areas and channels are admin lists (M-13). */
export const useSettings = () => useQuery({ queryKey: ["settings"], queryFn: () => api.get<Settings>("/settings"), staleTime: 60_000 });

export function useChangeStage() {
  const qc = useQueryClient();
  // Cancellation carries its reason and comment (client, 22 Nov)
  return async (id: string, stage: string, extra: { reason?: string; note?: string } = {}) => {
    await api.patch(`/leads/${id}/stage`, { stage, ...extra });
    await Promise.all([qc.invalidateQueries({ queryKey: ["leads"] }), qc.invalidateQueries({ queryKey: ["leads-summary"] })]);
  };
}
