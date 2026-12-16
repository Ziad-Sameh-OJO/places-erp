import { Inject, Injectable } from "@nestjs/common";
import type { Prisma, PrismaClient } from "@places/db";
import { TL_COMMENT } from "@places/domain";
import { PRISMA } from "../../core/database/database.module";

/** A campaign with the units it targets (4.20). */
export const CAMPAIGN = { include: { units: { select: { unit: { select: { id: true, code: true, project: true } } } } } } as const satisfies Prisma.CampaignDefaultArgs;

/** Data access only. Archived campaigns are gone from the screen; leads keep pointing at them. */
@Injectable()
export class CampaignsRepository {
  constructor(@Inject(PRISMA) private readonly db: PrismaClient) {}

  list() {
    return this.db.campaign.findMany({ where: { archivedAt: null }, orderBy: [{ startsOn: "desc" }, { createdAt: "desc" }], ...CAMPAIGN });
  }

  find(id: string) {
    return this.db.campaign.findFirst({ where: { id, archivedAt: null }, ...CAMPAIGN });
  }

  /** Every arrival per campaign, duplicates too (M-04 Q22), and how many of them are Qualified leads. */
  async counts(ids: string[]): Promise<Map<string, { leads: number; qualified: number }>> {
    const [all, qualified] = await Promise.all([
      this.db.leadArrival.groupBy({ by: ["campaignId"], where: { campaignId: { in: ids } }, _count: { _all: true } }),
      this.db.leadArrival.groupBy({ by: ["campaignId"], where: { campaignId: { in: ids }, lead: { qualified: true } }, _count: { _all: true } }),
    ]);
    const q = new Map(qualified.map((r) => [r.campaignId, r._count._all]));
    return new Map(all.map((r) => [r.campaignId!, { leads: r._count._all, qualified: q.get(r.campaignId) ?? 0 }]));
  }

  /** These campaigns' arrivals, each a duplicate or not and its lead's stage: what the CPL is divided by (client 29/11). */
  costArrivals(ids: string[]) {
    return this.db.leadArrival.findMany({ where: { campaignId: { in: ids } }, select: { campaignId: true, duplicate: true, lead: { select: { stage: true } } } });
  }

  /** The dashboard: every arrival in the filter (duplicates too, Q22), with its lead's Qualified mark, post and stage. */
  arrivals(where: Prisma.LeadArrivalWhereInput) {
    return this.db.leadArrival.findMany({ where, select: { channel: true, campaignId: true, duplicate: true, lead: { select: { qualified: true, post: true, stage: true } } } });
  }

  /**
   * 4.18 · the leads with an arrival in the filter that never became Qualified: what the dashboard may show of them,
   * never the mobile (the client's private data).
   */
  notQualified(where: Prisma.LeadArrivalWhereInput) {
    return this.db.lead.findMany({
      where: { qualified: false, arrivals: { some: where } },
      select: { id: true, code: true, name: true, channel: true, stage: true, arrivedAt: true, campaign: { select: { name: true } } },
    });
  }

  /** How many distinct leads arrived in the filter («X من Y»). */
  leadsIn(where: Prisma.LeadArrivalWhereInput) {
    return this.db.lead.count({ where: { arrivals: { some: where } } });
  }

  /** What people did on these leads (the system's own entries left out), for the latest comment and who wrote it. */
  peopleActs(leadIds: string[]) {
    // Nancy 16/12: a comment for the Team Leader stays between the TL and management
    return this.db.leadActivity.findMany({ where: { leadId: { in: leadIds }, byUserId: { not: null }, kind: { not: TL_COMMENT } }, select: { leadId: true, kind: true, text: true, byUserId: true, at: true } });
  }

  /** The names of these users (their employee file). */
  async names(userIds: string[]): Promise<Map<string, string>> {
    const rows = await this.db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true, employee: { select: { name: true } } } });
    return new Map(rows.map((u) => [u.id, u.employee?.name ?? u.email]));
  }

  /** Name, target and cost of these campaigns (archived ones too: their old leads still count). */
  byIds(ids: string[]) {
    return this.db.campaign.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, target: true, spent: true, startsOn: true, endsOn: true } });
  }

  /** The campaigns the filter covers, for «صرف الكامبينز»: archived ones too, their spend stays in the reports (client 29/11). */
  covered(where: Prisma.CampaignWhereInput) {
    return this.db.campaign.findMany({ where, select: { id: true, spent: true, startsOn: true, endsOn: true } });
  }

  /**
   * 14.13 · the deals that went through (not rejected or cancelled) on leads of the channel / campaign, with when their
   * lead came in: the period is the domain's (`dealsByLeadArrival`).
   */
  dealLeads(lead: Prisma.LeadWhereInput) {
    return this.db.deal.findMany({
      where: { status: { notIn: ["REJECTED", "CANCELLED"] }, leadId: { not: null }, lead: { is: lead } },
      select: { closedAt: true, lead: { select: { arrivedAt: true, campaignId: true } } },
    });
  }

  /** 4.19 · «أسماء الصفحات», in the order they were added, with how many live campaigns use each. */
  async pages() {
    const [rows, used] = await Promise.all([
      this.db.campaignPage.findMany({ orderBy: { createdAt: "asc" } }),
      this.db.campaign.findMany({ where: { archivedAt: null, NOT: { pages: { isEmpty: true } } }, select: { pages: true } }),
    ]);
    const n = new Map<string, number>();
    for (const c of used) for (const p of new Set(c.pages)) n.set(p, (n.get(p) ?? 0) + 1);
    return rows.map((p) => ({ id: p.id, name: p.name, campaigns: n.get(p.name) ?? 0 }));
  }

  page(id: string) {
    return this.db.campaignPage.findUnique({ where: { id } });
  }

  addPage(tx: Prisma.TransactionClient, name: string) {
    return tx.campaignPage.create({ data: { name } });
  }

  /** A rename moves every campaign on the old name to the new one (archived ones too: same page). */
  async renamePage(tx: Prisma.TransactionClient, id: string, from: string, to: string) {
    await tx.campaignPage.update({ where: { id }, data: { name: to } });
    return tx.$executeRaw`UPDATE "marketing"."Campaign" SET "pages" = array_replace("pages", ${from}, ${to}) WHERE ${from} = ANY("pages")`;
  }

  removePage(tx: Prisma.TransactionClient, id: string) {
    return tx.campaignPage.delete({ where: { id } });
  }

  create(tx: Prisma.TransactionClient, data: Prisma.CampaignUncheckedCreateInput) {
    return tx.campaign.create({ data });
  }

  /** 4.20 · the units it targets, as picked now. */
  async setUnits(tx: Prisma.TransactionClient, campaignId: string, unitIds: string[]) {
    await tx.campaignUnit.deleteMany({ where: { campaignId } });
    if (unitIds.length) await tx.campaignUnit.createMany({ data: unitIds.map((unitId) => ({ campaignId, unitId })) });
  }

  update(tx: Prisma.TransactionClient, id: string, data: Prisma.CampaignUncheckedUpdateInput) {
    return tx.campaign.update({ where: { id }, data });
  }
}
