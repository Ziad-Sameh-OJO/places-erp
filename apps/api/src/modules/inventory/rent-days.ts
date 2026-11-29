import { BadRequestException } from "@nestjs/common";
import type { ConfirmCloseInput } from "@places/contracts";
import { type UnitSide, RENT_ALERT_MONTHS, localDate, rentAlertDay, rentDatesProblem } from "@places/domain";

/** Q17 · the columns one side of a unit lives in. */
export const sideStatus = (side: UnitSide, status: "available" | "rented" | "sold") => (side === "type" ? { status } : { alsoStatus: status });

/** Client 29/11 · what a Rent side that isn't rented any more drops. */
export const RENT_CLEARED = { rentedUntil: null, rentAlertOn: null, rentAlertSentAt: null } as const;
const asDay = (d: string) => new Date(`${d}T00:00:00Z`);

/**
 * Client 29/11 · «مؤجرة لحد» (required) and how many months before it the alarm comes (6 unless Manar sets it),
 * checked against today in Cairo: the columns to write, with the alarm not sent yet (a day already past goes out on
 * the worker's next run).
 */
export function rentDays(d: ConfirmCloseInput): { rentedUntil: Date; rentAlertOn: Date; rentAlertSentAt: null } {
  if (!d.rentedUntil) throw new BadRequestException("اكتب «مؤجرة لحد»");
  const months = d.alertMonthsBefore ?? RENT_ALERT_MONTHS;
  const problem = rentDatesProblem({ rentedUntil: d.rentedUntil, alertMonthsBefore: months }, localDate(new Date()));
  if (problem) throw new BadRequestException(problem);
  return { rentedUntil: asDay(d.rentedUntil), rentAlertOn: asDay(rentAlertDay(d.rentedUntil, months)), rentAlertSentAt: null };
}
