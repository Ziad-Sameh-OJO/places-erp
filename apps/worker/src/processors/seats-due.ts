/**
 * Finance (client 2/12): a date coming up in the «Seats» accounts sheet reaches finance (the event's roles: the
 * accountant) and whoever may open that sheet, as a normal Places notification labelled «Seats»: once when it enters
 * its window, once on its day (a day off sends it on the next working day, late). Each one is claimed in
 * SheetDueAlert (row + column + occurrence + stage) in the same transaction as the notification, so it goes once.
 */
import { prisma } from "@places/db";
import { eventByKey, restedSince, seatDueText, seatsDue, type SeatDueKind, type SeatRepeat } from "@places/domain";
import { pushEvent } from "../push.ts";
import { tellEvent } from "../notify.ts";
import { workCalendar, workingDay } from "../calendar.ts";

const EVENT = "seats.due";
const LINK = "/sheets";

/** Finance by the event's roles, and everyone whose roles (or own override) open «Seats · الحسابات». */
async function audience(): Promise<string[]> {
  const rule = await prisma.notificationRule.findUnique({ where: { event: EVENT }, select: { toRoles: true } });
  const finance = new Set(rule?.toRoles ?? eventByKey(EVENT)!.toRoles);
  const users = await prisma.user.findMany({
    where: { status: "ACTIVE" },
    select: { id: true, overrides: { where: { module: "sheets_accounts" }, select: { actions: true } }, roles: { select: { role: { select: { key: true, permissions: { where: { module: "sheets_accounts" }, select: { actions: true } } } } } } },
  });
  // an override replaces the roles' set for the module (effectiveGrants); any action implies view
  return users.filter((u) => u.roles.some((r) => finance.has(r.role.key)) || (u.overrides[0] ? u.overrides[0].actions.length > 0 : u.roles.some((r) => r.role.permissions.some((p) => p.actions.length > 0)))).map((u) => u.id);
}

export async function seatsDueTick(now = new Date()): Promise<number> {
  const today = await workingDay(now);
  if (!today) return 0;
  const [columns, rows] = await Promise.all([
    prisma.sheetColumn.findMany({ select: { id: true, name: true, type: true, fixed: true, dueKind: true, amountColumnId: true, repeat: true, alertDays: true }, orderBy: [{ fixed: { sort: "asc", nulls: "last" } }, { position: "asc" }, { createdAt: "asc" }] }),
    prisma.sheetRow.findMany({ select: { id: true, cells: true }, orderBy: [{ position: "asc" }, { createdAt: "asc" }] }),
  ]);
  const items = seatsDue(
    columns.map((c) => ({ ...c, dueKind: c.dueKind as SeatDueKind | null, repeat: c.repeat as SeatRepeat | null })),
    rows.map((r) => ({ id: r.id, cells: (r.cells ?? {}) as Record<string, string> })),
    today,
    // a contract end / increase / other date that fell on the days off before today: its on-the-day alert goes out now,
    // late (the claim below keeps it to once; a collection or payment is already looked for 7 days back)
    restedSince(today, await workCalendar()),
  );
  if (!items.length) return 0;
  const userIds = await audience();
  if (!userIds.length) return 0;
  let sent = 0;
  for (const item of items) {
    const text = seatDueText(item);
    const told = await prisma.$transaction(async (tx) => {
      const claimed = await tx.sheetDueAlert.createMany({
        data: [{ rowId: item.rowId, columnId: item.columnId, dueOn: new Date(`${item.dueOn}T00:00:00Z`), stage: item.daysLeft > 0 ? "window" : "day" }],
        skipDuplicates: true,
      });
      if (!claimed.count) return false;
      await tellEvent(tx, EVENT, { userIds, text, link: LINK });
      return true;
    });
    if (!told) continue;
    sent++;
    await pushEvent(EVENT, { userIds, text, link: LINK });
  }
  return sent;
}
