/**
 * Client 29/11 (M-03): a rented Rent unit's alarm («الألارم قبلها بـ 6 شهور», or the months Manar set) reaches Manar on
 * its day: a notification and a follow-up task with the owner. Only on a working day; a day off sends it on the next
 * one (rentAlertDue reads «from its day on»). Each alarm goes once: rentAlertSentAt is claimed in the same transaction.
 */
import { prisma } from "@places/db";
import { rentAlertDue } from "@places/domain";
import { pushEvent } from "../push.ts";
import { tellEvent } from "../notify.ts";
import { workingDay } from "../calendar.ts";

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
/** 2027-05-12 → 12/5/2027, the way the screens write a day */
const shown = (day: string) => day.split("-").reverse().map((p, i) => (i < 2 ? String(Number(p)) : p)).join("/");

export async function rentEndingTick(now = new Date()): Promise<number> {
  const today = await workingDay(now);
  if (!today) return 0;
  const units = await prisma.unit.findMany({
    where: {
      archivedAt: null, rentAlertSentAt: null, rentAlertOn: { lte: new Date(`${today}T00:00:00Z`) },
      OR: [{ type: "Rent", status: "rented" }, { alsoType: "Rent", alsoStatus: "rented" }],
    },
    select: { id: true, code: true, project: true, type: true, status: true, alsoType: true, alsoStatus: true, rentedUntil: true, rentAlertOn: true, rentAlertSentAt: true },
  });
  const due = units.filter((u) => u.rentedUntil && rentAlertDue({ ...u, rentAlertOn: u.rentAlertOn && isoDay(u.rentAlertOn) }, today));
  if (!due.length) return 0;
  const manar = await prisma.user.findFirst({ where: { status: "ACTIVE", roles: { some: { role: { key: "inventory" } } } }, orderBy: { createdAt: "asc" }, select: { id: true } });
  if (!manar) return 0;
  let sent = 0;
  for (const u of due) {
    const text = `الوحدة ${u.code} (${u.project}) هتفضى يوم ${shown(isoDay(u.rentedUntil!))} · كلّم المالك`;
    const link = `/inventory?unit=${u.id}`;
    const done = await prisma.$transaction(async (tx) => {
      // claimed here: a second run (or a second worker) finds it sent
      const claimed = await tx.unit.updateMany({ where: { id: u.id, rentAlertSentAt: null }, data: { rentAlertSentAt: now } });
      if (!claimed.count) return false;
      const t = await tx.task.create({ data: { kind: "followup", unitId: u.id, byUserId: null, toUserId: manar.id, dueOn: new Date(`${today}T00:00:00Z`), note: text }, select: { id: true } });
      await tx.auditLog.create({ data: { module: "tasks", entity: "Task", entityId: t.id, action: "create", after: { kind: "followup", unitId: u.id, toUserId: manar.id, by: "system", reason: "rent-ending" } } });
      await tx.auditLog.create({ data: { module: "inventory", entity: "Unit", entityId: u.id, action: "rent-alert", after: { rentAlertSentAt: now, taskId: t.id } } });
      await tellEvent(tx, "unit.rent_ending", { userIds: [manar.id], text, link });
      return true;
    });
    if (!done) continue;
    sent++;
    await pushEvent("unit.rent_ending", { userIds: [manar.id], text, link });
  }
  return sent;
}
