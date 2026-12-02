/**
 * client 2/12 «داشبورد التيم ليدر»: the Team Leader hears it BEFORE one of his people takes a Threshold — from the middle
 * of the open quarter, a card whose live score is under the Threshold band (domain thresholdWarning). Once per person
 * per quarter: the bell row with that person's link is the memory, written under a lock on the person.
 */
import { prisma } from "@places/db";
import { itemAchievement, quarterLabel, thresholdWarnLink, thresholdWarning, type Method } from "@places/domain";
import { workingDay } from "../calendar.ts";
import { pushEvent } from "../push.ts";

const EVENT = "kpi.threshold_warn";

export async function tlThresholdWarnTick(now = new Date()): Promise<number> {
  const today = await workingDay(now);
  if (!today) return 0;
  const q = await prisma.kpiQuarter.findFirst({ orderBy: { id: "desc" } });
  if (!q || q.status !== "open") return 0;
  const [b, cards] = await Promise.all([
    prisma.kpiBands.findUnique({ where: { id: "default" } }),
    prisma.kpiCard.findMany({
      where: { quarter: q.id, employee: { teamLeader: { isNot: null } } },
      include: { employee: { select: { id: true, name: true, teamLeader: { select: { userId: true } } } }, items: { include: { _count: { select: { deliveries: true } } } } },
    }),
  ]);
  const bands = b ? { top: b.top, full: b.full, partial: b.partial, low: b.low, rewardPercent: b.rewardPct, cutPercent: b.cutPct } : undefined;
  let told = 0;
  for (const c of cards) {
    const tl = c.employee.teamLeader!.userId;
    const score = c.items.reduce((s, it) => s + it.weight * itemAchievement({ method: it.method as Method, direction: it.direction as "at-least" | "at-most", goal: Number(it.goal),
      value: it.value == null ? null : Number(it.value), required: it.required, delivered: it._count.deliveries }), 0);
    if (!thresholdWarning({ score, quarter: q.id, today, open: true }, bands)) continue;
    const link = thresholdWarnLink(c.employee.id, q.id), text = `${c.employee.name} قرّب ياخد Threshold في ${quarterLabel(q.id)}: KPIs ${Math.round(score)}%`;
    const sent = await prisma.$transaction(async (tx) => {
      // a second worker (or a retry) waits here and then finds the row
      await tx.$queryRaw`SELECT id FROM hr."Employee" WHERE id = ${c.employee.id} FOR UPDATE`;
      if (await tx.notification.findFirst({ where: { userId: tl, event: EVENT, link }, select: { id: true } })) return false;
      await tx.notification.create({ data: { userId: tl, event: EVENT, text, link, important: true } });
      return true;
    });
    if (sent) { told++; await pushEvent(EVENT, { userIds: [tl], text, link }); }
  }
  return told;
}
