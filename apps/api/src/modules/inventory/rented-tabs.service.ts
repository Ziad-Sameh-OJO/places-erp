import { ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { PrismaClient } from "@places/db";
import type { RentedTabInput, RentedTabView, UnitFilters } from "@places/contracts";
import { PRISMA } from "../../core/database/database.module";
import { AuditService } from "../../core/audit/audit.service";
import type { CurrentUser } from "../../core/auth/current-user.decorator";
import { InventoryRepository } from "./inventory.repository";
import { shownFilters, unitScope, webAdFilter, withMissing } from "./inventory.service";

const NO_TAB = "التاب ده مش موجود";

/**
 * client 14/12 · the «Rented» sheet's tabs at the bottom (Rented New Cairo, Rented Zayed, Rented Clinic…), like the
 * client's Excel. The inventory team adds, renames and removes them (the area tabs' rule: inventory edit). Audited.
 */
@Injectable()
export class RentedTabsService {
  constructor(@Inject(PRISMA) private readonly db: PrismaClient, private readonly repo: InventoryRepository, private readonly audit: AuditService) {}

  /** The tabs in order, each with the rented units in it under the list's other filters. */
  async list(me: CurrentUser, filters: UnitFilters): Promise<RentedTabView[]> {
    const tabs = await this.repo.rentedTabs();
    const hidden = me.fields.hidden("inventory"), f = webAdFilter(shownFilters(filters, hidden), me);
    const s = unitScope(me); // the list's own scope: the ?q= search never matches an owner field hidden from the person (M-09)
    // the Rented sheet's list keeps an area tab picked on another tab (it counts within it), so its tab counts do too
    const counts = await this.repo.rentedTabCounts(s, await withMissing(this.repo, s, { ...f, rentedTabId: undefined }), tabs, f.tabId ? await this.repo.areaTabs() : []);
    return tabs.map((t, i) => ({ ...t, count: counts[i]! }));
  }

  async create(me: CurrentUser, input: RentedTabInput) {
    return this.db.$transaction(async (tx) => {
      await this.refuseTwin(tx, input.name, null);
      const last = await tx.rentedTab.aggregate({ _max: { sort: true } });
      const tab = await tx.rentedTab.create({ data: { name: input.name, areas: [...new Set(input.areas)], sort: (last._max.sort ?? 0) + 1 } });
      await this.audit.record({ module: "inventory", entity: "RentedTab", entityId: tab.id, action: "create", userId: me.id, after: { name: tab.name, areas: tab.areas } }, tx);
      return { id: tab.id };
    });
  }

  async update(me: CurrentUser, id: string, input: RentedTabInput) {
    await this.db.$transaction(async (tx) => {
      const before = await tx.rentedTab.findUnique({ where: { id } });
      if (!before) throw new NotFoundException(NO_TAB);
      await this.refuseTwin(tx, input.name, id);
      const tab = await tx.rentedTab.update({ where: { id }, data: { name: input.name, areas: [...new Set(input.areas)] } });
      await this.audit.record({ module: "inventory", entity: "RentedTab", entityId: id, action: "update", userId: me.id,
        before: { name: before.name, areas: before.areas }, after: { name: tab.name, areas: tab.areas } }, tx);
    });
  }

  /** The tab goes; units Manar had put in it go back to their area's tab. */
  async remove(me: CurrentUser, id: string) {
    await this.db.$transaction(async (tx) => {
      const tab = await tx.rentedTab.findUnique({ where: { id } });
      if (!tab) throw new NotFoundException(NO_TAB);
      const units = await tx.unit.count({ where: { rentedTabId: id } });
      await tx.rentedTab.delete({ where: { id } });
      await this.audit.record({ module: "inventory", entity: "RentedTab", entityId: id, action: "delete", userId: me.id, before: { name: tab.name, areas: tab.areas, units } }, tx);
    });
  }

  private async refuseTwin(tx: Pick<PrismaClient, "rentedTab">, name: string, except: string | null) {
    const twin = await tx.rentedTab.findFirst({ where: { name: { equals: name, mode: "insensitive" }, ...(except ? { id: { not: except } } : {}) } });
    if (twin) throw new ConflictException(`فيه تاب اسمه «${twin.name}»`);
  }
}
