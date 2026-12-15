/**
 * Nancy 14/12: an official holiday rings whoever has the HR information («الـ HR: يشوف», by a role or given to the
 * person) a week before it and the day before (holidayAlarm in @places/domain), each once. Every day, days off too.
 */
import { prisma } from "@places/db";
import { pushEvent } from "../push.ts";
import { eventByKey, holidayAlarm, localDate } from "@places/domain";

const day = (d: Date) => d.toISOString().slice(0, 10);

/** Active people who may view HR: through one of their roles, unless their own override took it away; or by override. */
async function hrViewers(): Promise<string[]> {
  const [byRole, overrides] = await Promise.all([
    prisma.user.findMany({ where: { status: "ACTIVE", roles: { some: { role: { permissions: { some: { module: "hr", actions: { has: "view" } } } } } } }, select: { id: true } }),
    prisma.permissionOverride.findMany({ where: { module: "hr", user: { status: "ACTIVE" } }, select: { userId: true, actions: true } }),
  ]);
  const off = new Set(overrides.filter((o) => !o.actions.includes("view")).map((o) => o.userId));
  return [...new Set([...byRole.map((u) => u.id).filter((id) => !off.has(id)), ...overrides.filter((o) => o.actions.includes("view")).map((o) => o.userId)])];
}

export async function holidayAlarmTick(now = new Date()): Promise<void> {
  const today = localDate(now);
  const soon = new Date(Date.parse(`${today}T00:00:00Z`) + 8 * 86_400_000);
  const rows = await prisma.holiday.findMany({ where: { from: { gte: new Date(`${today}T00:00:00Z`), lte: soon } }, orderBy: { from: "asc" } });
  if (!rows.length) return;
  const ev = eventByKey("hr.holiday_soon")!;
  const rule = await prisma.notificationRule.findUnique({ where: { event: ev.key } });
  const extra = rule ? (await prisma.user.findMany({ where: { status: "ACTIVE", roles: { some: { role: { key: { in: rule.toRoles } } } } }, select: { id: true } })).map((u) => u.id) : [];
  const to = [...new Set([...(await hrViewers()), ...extra])];
  if (!to.length) return;
  for (const h of rows) {
    const which = holidayAlarm(day(h.from), today, { week: !!h.weekAlarmAt, day: !!h.dayAlarmAt });
    if (!which) continue;
    const range = day(h.from) === day(h.to) ? day(h.from) : `من ${day(h.from)} لحد ${day(h.to)}`;
    const text = `${which === "day" ? "بكرة" : "الأسبوع الجاي"} إجازة رسمية: ${h.label} (${range})`;
    const field = which === "day" ? "dayAlarmAt" : "weekAlarmAt";
    const rang = await prisma.$transaction(async (tx) => {
      const claimed = await tx.holiday.updateMany({ where: { id: h.id, [field]: null }, data: which === "day" ? { dayAlarmAt: now, weekAlarmAt: h.weekAlarmAt ?? now } : { weekAlarmAt: now } });
      if (!claimed.count) return false;
      await tx.notification.createMany({ data: to.map((userId) => ({ userId, event: ev.key, text, link: "/hr", important: true })) });
      return true;
    });
    if (rang) await pushEvent(ev.key, { userIds: to, text, link: "/hr" });
  }
}
