/**
 * client 2/12 «داشبورد التيم ليدر»: the owners' page with the Team Leader's own team only, and «محتاج انتباهك» as
 * warnings he gets BEFORE one of his people takes a Threshold or a block, not after.
 */
import { DEFAULT_BANDS, bandOf, quarterMidpoint, type Bands } from "./kpi.ts";

/** The TL's team: himself and the people he leads (data scope «team», M-09 2.7). Another team's record is never in it. */
export const onTeam = (teamIds: readonly string[], employeeId: string | null | undefined): boolean => !!employeeId && teamIds.includes(employeeId);

/** client 2/12: a lead of his team with nothing written on it by a person for more than this many hours. */
export const TL_IDLE_HOURS = 24;
/** The instant the 24 hours start from: anything written by a person since then means the lead isn't idle. */
export const tlIdleSince = (now: Date): Date => new Date(now.getTime() - TL_IDLE_HOURS * 3_600_000);

/**
 * client 2/12 «قرّب ياخد Threshold»: from the middle of the open quarter (11.6 «نص الربع»), a card whose live score is
 * under the Threshold band would take it if the quarter closed today. Before the middle every score is still low.
 */
export function thresholdWarning(c: { score: number; quarter: string; today: string; open: boolean }, b: Bands = DEFAULT_BANDS): boolean {
  return c.open && c.today >= quarterMidpoint(c.quarter) && bandOf(c.score, b) === "threshold";
}

/** The warning's link: one per member per quarter, so the daily job tells his TL once (the bell row is the memory). */
export const thresholdWarnLink = (employeeId: string, quarter: string): string => `/dashboard?warn=${employeeId}&q=${quarter}`;
