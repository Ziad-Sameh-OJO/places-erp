import { Inject, Injectable } from "@nestjs/common";
import type { PrismaClient } from "@places/db";
import { type Action, type DataScope, type FieldMode, type FieldRules, type ModuleKey, effectiveGrants, fieldAccess, gateReports, gateUnitDelete, mergeFieldRules, partAccess, partId, withPersonFields, withSentRows, withOwnerData, type RoleParts } from "@places/domain";
import { PRISMA } from "../database/database.module";
import type { CurrentUser } from "../auth/current-user.decorator";

/** Turns the database's roles + per-person overrides into the domain's Grants (same rule the demo used). */
@Injectable()
export class GrantsService {
  constructor(@Inject(PRISMA) private readonly db: PrismaClient) {}

  /**
   * `db` can be a transaction, so a change can be checked (e.g. «don't lock yourself out») before it commits.
   * `ownParts: false` leaves out the person's own part exceptions (what their roles give, for «الصلاحيات»).
   */
  async currentUser(userId: string, db: Pick<PrismaClient, "user"> = this.db, opts: { ownParts?: boolean } = {}): Promise<CurrentUser> {
    // client 10/12: Not Active rows Manar sent this person (as a task) open the page to them
    const sent = !!(await this.db.notActiveRow.findFirst({ where: { assignedTo: userId }, select: { id: true } }));
    const u = await db.user.findUniqueOrThrow({
      where: { id: userId },
      include: { roles: { include: { role: { include: { permissions: true, fieldRules: true, partRules: true } } } }, overrides: true, fieldOverrides: true, partOverrides: true, reportsAccess: { select: { userId: true } }, ownerDataAccess: { select: { userId: true } }, employee: { include: { teamMembers: { select: { id: true } } } } },
    });
    const roles = u.roles.map(({ role }) => ({
      scope: role.scope.toLowerCase() as DataScope,
      modules: Object.fromEntries(role.permissions.map((p) => [p.module, p.actions as Action[]])) as Partial<Record<ModuleKey, Action[]>>,
    }));
    // M-09 field permissions: each role's «read» / «hide» fields, merged the most permissive way
    const merged = mergeFieldRules(u.roles.map(({ role }) => {
      const r: Partial<Record<ModuleKey, Record<string, FieldMode>>> = {};
      for (const f of role.fieldRules) (r[f.module as ModuleKey] ??= {})[f.field] = f.mode as FieldMode;
      return r as FieldRules;
    }));
    // client 14/12: the person's own field exceptions over their roles'
    const own: Partial<Record<ModuleKey, Record<string, FieldMode>>> = {};
    for (const f of u.fieldOverrides) (own[f.module as ModuleKey] ??= {})[f.field] = f.mode as FieldMode;
    const personal = withPersonFields(merged, own as FieldRules);
    // client 29/11: Manar opened the owners' data to this person, whatever their roles hide
    const fieldRules = u.ownerDataAccess ? withOwnerData(personal) : personal;
    const overrides = Object.fromEntries(u.overrides.map((o) => [o.module, o.actions as Action[]])) as Partial<Record<ModuleKey, Action[]>>;
    // 11.20: «التقارير والتارجت» is the heads' and whoever they listed, whatever the roles say
    const grants = gateUnitDelete(withSentRows(gateReports(effectiveGrants(roles, overrides), u.roles.map(({ role }) => role.key), !!u.reportsAccess), sent), u.roles.map(({ role }) => role.key));
    // client 16/12: the parts of the pages (tabs, sections, buttons) each role closes, and the person's own exceptions
    const roleParts: RoleParts[] = u.roles.map(({ role }, i) => ({ ...roles[i]!, closed: new Set(role.partRules.map((r) => partId(r.module as ModuleKey, r.part))) }));
    const ownParts = opts.ownParts === false ? new Map<string, boolean>() : new Map(u.partOverrides.map((o) => [partId(o.module as ModuleKey, o.part), o.open]));
    return {
      id: u.id,
      name: u.employee?.name ?? u.email,
      email: u.email,
      emailNotifications: u.emailNotifications,
      roles: [...u.roles].sort((a, b) => Number(b.primary) - Number(a.primary)).map(({ role }) => role.key),
      roleLabels: [...u.roles].sort((a, b) => Number(b.primary) - Number(a.primary)).map(({ role }) => role.label),
      employeeId: u.employee?.id ?? null,
      grants,
      parts: partAccess(grants, roleParts, ownParts),
      fieldRules,
      fields: fieldAccess(fieldRules),
      ownerData: !!u.ownerDataAccess,
      teamIds: u.employee ? [u.employee.id, ...u.employee.teamMembers.map((m) => m.id)] : [],
      department: u.employee?.department ?? null,
    };
  }
}
