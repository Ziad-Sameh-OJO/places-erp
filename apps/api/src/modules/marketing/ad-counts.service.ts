import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { PrismaClient } from "@places/db";
import type { AdCountInput, AdCountRow } from "@places/contracts";
import { PRISMA } from "../../core/database/database.module";
import { AuditService } from "../../core/audit/audit.service";
import type { CurrentUser } from "../../core/auth/current-user.decorator";

const NOT_FOUND = "الرقم ده مش موجود";
const date = (day: string) => new Date(`${day}T00:00:00Z`);
const row = (r: { id: string; day: Date; channel: string; count: number }): AdCountRow => ({ id: r.id, day: r.day.toISOString().slice(0, 10), channel: r.channel, count: r.count });

/**
 * client 29/11 · «عدد الإعلانات» per channel: marketing types how many ads ran (a day's, or a week's / month's total on
 * its first day); the owners' dashboard adds them up for its period. Small enough to read Prisma here (as CompetitorsService).
 */
@Injectable()
export class AdCountsService {
  constructor(@Inject(PRISMA) private readonly db: PrismaClient, private readonly audit: AuditService) {}

  async list(month: string): Promise<AdCountRow[]> {
    const from = date(`${month}-01`), to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
    return (await this.db.adCount.findMany({ where: { day: { gte: from, lt: to } }, orderBy: [{ day: "desc" }, { channel: "asc" }] })).map(row);
  }

  /** The dashboard: the ads of the days from … to (both included) by channel, most first. */
  async byChannel(from: string, to: string): Promise<{ channel: string; count: number }[]> {
    const rows = await this.db.adCount.groupBy({ by: ["channel"], where: { day: { gte: date(from), lte: date(to) } }, _sum: { count: true } });
    return rows.map((r) => ({ channel: r.channel, count: r._sum.count ?? 0 })).sort((a, b) => b.count - a.count);
  }

  add(me: CurrentUser, input: AdCountInput): Promise<AdCountRow> {
    return this.db.$transaction(async (tx) => {
      const r = row(await tx.adCount.create({ data: { day: date(input.day), channel: input.channel, count: input.count, createdById: me.id } }));
      await this.audit.record({ module: "marketing", entity: "AdCount", entityId: r.id, action: "create", userId: me.id, after: { ...r, summary: `عدد إعلانات ${r.channel} يوم ${r.day}: ${r.count}` } }, tx);
      return r;
    });
  }

  async edit(me: CurrentUser, id: string, input: AdCountInput): Promise<AdCountRow> {
    const before = await this.find(id);
    return this.db.$transaction(async (tx) => {
      const r = row(await tx.adCount.update({ where: { id }, data: { day: date(input.day), channel: input.channel, count: input.count } }));
      await this.audit.record({ module: "marketing", entity: "AdCount", entityId: id, action: "update", userId: me.id, before, after: { ...r, summary: `عدد إعلانات ${r.channel} يوم ${r.day}: ${r.count}` } }, tx);
      return r;
    });
  }

  async remove(me: CurrentUser, id: string): Promise<void> {
    const before = await this.find(id);
    await this.db.$transaction(async (tx) => {
      await tx.adCount.delete({ where: { id } });
      await this.audit.record({ module: "marketing", entity: "AdCount", entityId: id, action: "delete", userId: me.id, before }, tx);
    });
  }

  private async find(id: string): Promise<AdCountRow> {
    const r = await this.db.adCount.findUnique({ where: { id } });
    if (!r) throw new NotFoundException(NOT_FOUND);
    return row(r);
  }
}
