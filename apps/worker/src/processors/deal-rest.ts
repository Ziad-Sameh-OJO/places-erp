/**
 * client 2/12 «فاضل فلوس من الصفقة؟ أيوه»: on the day Ahmed gave for the remainder of a deal's collection, the accountant
 * (finance.deal_rest's roles) hears of it. Once a day on a working day; a day that fell on a day off goes out the next
 * working day. Only the deal's last collection counts (a later one replaces the answer), and only while the deal is still
 * being collected. Idempotent: the reminder is claimed on the collection in the same transaction as the notification.
 */
import { prisma } from "@places/db";
import { eventByKey, formatEGP, fromDecimal } from "@places/domain";
import { pushEvent } from "../push.ts";
import { workingDay } from "../calendar.ts";
import { tellEvent } from "../notify.ts";

const EVENT = "finance.deal_rest";

export async function dealRestTick(now = new Date()): Promise<number> {
  const today = await workingDay(now);
  if (!today) return 0;
  const rows = await prisma.payment.findMany({
    where: { rest: { not: null }, restDueOn: { lte: new Date(`${today}T00:00:00Z`) }, restNotifiedAt: null, deal: { status: { in: ["APPROVED", "PARTIALLY_COLLECTED"] } } },
    select: { id: true, rest: true, restDueOn: true, deal: { select: { id: true, code: true, company: true, payments: { select: { id: true }, orderBy: [{ receivedAt: "desc" }, { createdAt: "desc" }], take: 1 } } } },
  });
  const due = rows.filter((p) => p.deal.payments[0]?.id === p.id);
  if (!due.length) return 0;
  const ev = eventByKey(EVENT)!;
  const rule = await prisma.notificationRule.findUnique({ where: { event: EVENT } });
  const userIds = (await prisma.user.findMany({ where: { status: "ACTIVE", roles: { some: { role: { key: { in: rule?.toRoles ?? [...ev.toRoles] } } } } }, select: { id: true } })).map((u) => u.id);
  let sent = 0;
  for (const p of due) {
    const n = await prisma.$transaction(async (tx) => {
      if (!(await tx.payment.updateMany({ where: { id: p.id, restNotifiedAt: null }, data: { restNotifiedAt: now } })).count) return null; // claimed by another run
      const text = `باقي تحصيل ${p.deal.code} (${p.deal.company}) · ${formatEGP(fromDecimal(p.rest!.toFixed(2)))} · ميعاده ${p.restDueOn!.toISOString().slice(0, 10)}`;
      const note = { userIds, text, link: `/deals?open=${p.deal.id}` };
      await tellEvent(tx, EVENT, note);
      return note;
    });
    if (n) { await pushEvent(EVENT, n); sent += userIds.length; }
  }
  return sent;
}
