import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Prisma, PrismaClient } from "@places/db";
import type { OwnerDataAccessView } from "@places/contracts";
import { OWNER_DATA_ELIGIBLE, UNIT_PRIVATE_ROLE, grantsOwnerData } from "@places/domain";
import { PRISMA } from "../../core/database/database.module";
import { AuditService } from "../../core/audit/audit.service";
import { NotificationsService } from "../../core/notifications/notifications.service";
import type { CurrentUser } from "../../core/auth/current-user.decorator";
import { needPart } from "../../core/authz/parts";

/**
 * Client 29/11: «منار فقط اللي بتشوف [بيانات الملاك] وهي بتتحكم في البرميشن مين يشوفها تاني». Manar (and the Super
 * Admin) switch the owners' data on for a person; GrantsService reads it on every request, so it applies at once.
 */
@Injectable()
export class OwnerDataService {
  constructor(@Inject(PRISMA) private readonly db: PrismaClient, private readonly audit: AuditService, private readonly notifications: NotificationsService) {}

  private grantor(me: CurrentUser) {
    if (!grantsOwnerData(me.roles)) throw new ForbiddenException("ده لمنار بس");
    // client 16/12 (Nancy): the sheet's «مين يشوف بيانات الملاك» is a part on «inventory: view». The gate stays the role
    // (the endpoint has no action of its own), so the part closes it only where that action is open to close it under
    if (me.grants.can("inventory", "view")) needPart(me, "inventory", "btnOwnerAccess");
  }

  /**
   * Who it may be opened to: the Office Manager and the Super Admins (client 14/12), active, but never the Inventory
   * Manager (she always sees it) or the one asking. `granted`: people who hold it whatever they are now (their role
   * changed, they left): the grant still applies (GrantsService), so they're listed to be switched off.
   */
  private people(me: CurrentUser, granted: string[] = []) {
    const eligible: Prisma.UserWhereInput = { status: "ACTIVE",
      AND: [{ roles: { none: { role: { key: UNIT_PRIVATE_ROLE } } } }, { roles: { some: { role: { key: { in: [...OWNER_DATA_ELIGIBLE] } } } } }] };
    return this.db.user.findMany({
      where: { employee: { isNot: null }, id: { not: me.id }, OR: [eligible, ...(granted.length ? [{ id: { in: granted } }] : [])] },
      select: { id: true, employee: { select: { name: true } }, roles: { select: { primary: true, role: { select: { label: true } } } } },
      orderBy: { employee: { name: "asc" } },
    });
  }

  async list(me: CurrentUser): Promise<OwnerDataAccessView> {
    this.grantor(me);
    const on = await this.db.ownerDataAccess.findMany({ select: { userId: true } });
    const people = await this.people(me, on.map((x) => x.userId));
    return {
      people: people.map((u) => ({ userId: u.id, name: u.employee?.name ?? "", role: (u.roles.find((r) => r.primary) ?? u.roles[0])?.role.label ?? "" })),
      on: on.map((x) => x.userId),
    };
  }

  async set(me: CurrentUser, userId: string, on: boolean) {
    this.grantor(me);
    const had = !!(await this.db.ownerDataAccess.findUnique({ where: { userId } }));
    // opening it needs someone it may be opened to; a grant already there can always be switched off
    const person = (await this.people(me, had ? [userId] : [])).find((u) => u.id === userId);
    if (!person) throw new NotFoundException("الشخص ده مش موجود");
    const name = person.employee?.name ?? "";
    if (had === on) return;
    await this.db.$transaction(async (tx) => {
      if (on) await tx.ownerDataAccess.create({ data: { userId, grantedById: me.id } });
      else await tx.ownerDataAccess.deleteMany({ where: { userId } });
      await this.audit.record({ module: "inventory", entity: "OwnerDataAccess", entityId: userId, action: on ? "grant" : "revoke", userId: me.id,
        after: { on, summary: on ? `${name} بقى يشوف بيانات الملاك` : `${name} مبقاش يشوف بيانات الملاك` } }, tx);
    });
    await this.notifications.notify({ event: "inventory.owner_data", link: "/inventory", userIds: [userId],
      text: on ? `${me.name} سمحتلك تشوف بيانات الملاك` : `${me.name} قفلت عليك بيانات الملاك` });
  }
}
