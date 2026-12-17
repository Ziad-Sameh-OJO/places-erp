import type { Prisma } from "@places/db";
import type { AuditService } from "../../core/audit/audit.service";

/**
 * M-03 2.17 · the units' open «متابعة مع المالك» tasks are done: the owner was spoken to, so the stale-units job opens
 * the next one when the Last update is late again (it never opens a second while one is open). The inventory's own (that
 * job makes them); a plain function so the owner's file (M-10 2.4 «ابديت مع المالك») closes them too, as InventoryService
 * already depends on ClientsService. Audited in the caller's transaction.
 */
export async function closeUnitFollowups(tx: Prisma.TransactionClient, audit: AuditService, userId: string, unitIds: string[], now: Date) {
  if (!unitIds.length) return;
  const open = await tx.task.findMany({ where: { unitId: { in: unitIds }, kind: "followup", status: { not: "done" } }, select: { id: true, status: true } });
  await tx.task.updateMany({ where: { id: { in: open.map((t) => t.id) } }, data: { status: "done", doneAt: now } });
  for (const t of open) await audit.record({ module: "tasks", entity: "Task", entityId: t.id, action: "status", userId, before: { status: t.status }, after: { status: "done" } }, tx);
}
