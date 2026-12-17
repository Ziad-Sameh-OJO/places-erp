import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { env } from "../../config/env";
import type { Prisma, PrismaClient } from "@places/db";
import type { AuditFilters, Matrix, Overrides, PersonFieldsInput, PersonFieldsView, PersonPartsInput, PersonPartsView, RoleFieldsInput, RolePartsInput, RolePartsView, RoleInput, RoleUpdate, UserDashboardInput, UserFilters, UserInput, UserStatusCounts, UserUpdate } from "@places/contracts";
import {
  ACTIONS, ACTION_LABEL, PARTS, partDef, partNeeds, partsRidingOn, type Action, type DataScope, MODULES, MODULE_LABEL, type ModuleKey, OPS_HEAD, effectiveGrants, keepsAccessAdmin,
  FIELDS, type FieldMode, type FieldRules, canSendReset, defaultFieldRules, fieldRuleProblem, fieldWithinOwn, mergeFieldRules, normalizeActions, withPersonFields, readsWholeAuditLog, teamUnder, withinOwnPermissions, withoutFields,
} from "@places/domain";
import { PRISMA } from "../../core/database/database.module";
import { AuditService } from "../../core/audit/audit.service";
import { AuthService } from "../../core/auth/auth.service";
import { GrantsService } from "../../core/authz/grants.service";
import { NotificationsService } from "../../core/notifications/notifications.service";
import type { CurrentUser } from "../../core/auth/current-user.decorator";
import { AccessRepository } from "./access.repository";
import { EXPORT_LIMIT } from "../../core/http/excel";
import { hideUser, keepUser, shownUserFilters, wholeUser } from "./access-fields";

type Tx = Prisma.TransactionClient;
const ADMIN = "admin";

/**
 * M-09 use cases. Three rules on top of the permission check of each endpoint:
 *  - only a Super Admin can give or take the Super Admin role;
 *  - nobody can remove their own right to manage permissions (the change is rolled back);
 *  - built-in roles and roles that still have people can't be deleted;
 *  - the Operations Head changes only his team's exceptions, inside his own permissions (M-09 2.2 · 4.1).
 * Every permission change also reaches the Super Admin (6.1).
 */
@Injectable()
export class AccessService {
  constructor(
    @Inject(PRISMA) private readonly db: PrismaClient,
    private readonly repo: AccessRepository,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly grants: GrantsService,
    private readonly notifications: NotificationsService,
  ) {}

  /* ---------------- users ---------------- */

  async listUsers(me: CurrentUser, filters: UserFilters) {
    const hidden = me.fields.hidden("access"), f = shownUserFilters(filters, hidden);
    const [items, total] = await this.repo.listUsers(f, hidden);
    return { items: items.map((u) => hideUser(u, hidden)), total, page: f.page, pageSize: f.pageSize };
  }

  /** 12.13 · the four cards over «المستخدمين» (demo admin.js): how many accounts in each status, every user. */
  async statusCounts(): Promise<UserStatusCounts> {
    const [rows, locked] = await this.repo.statusCounts();
    const n = (k: string) => rows.find((r) => r.status === k)?._count?._all ?? 0;
    // a 15-minute lock keeps the status ACTIVE (client 29/11): count it under «مقفول», not «نشط»
    return { ACTIVE: n("ACTIVE") - locked, INVITED: n("INVITED"), LOCKED: locked, DISABLED: n("DISABLED") };
  }

  async departments(): Promise<string[]> {
    return (await this.repo.departments()).map((e) => e.department);
  }

  /** Every user matching the filters, for the Excel export (audited: who exported what). */
  async usersForExport(me: CurrentUser, filters: UserFilters) {
    const hidden = me.fields.hidden("access"), f = shownUserFilters(filters, hidden);
    const rows = (await this.repo.allUsers(f, EXPORT_LIMIT, hidden)).map((u) => hideUser(u, hidden));
    await this.audit.record({ module: "access", entity: "User", entityId: "export", action: "export", userId: me.id, after: { filters: f, rows: rows.length } });
    return rows;
  }

  async getUser(id: string) {
    const u = await this.repo.user(id);
    if (!u) throw new NotFoundException();
    return u;
  }

  /** The account as `me` may see it (M-09 field permissions). */
  async userFor(me: CurrentUser, id: string) {
    return hideUser(await this.getUser(id), me.fields.hidden("access"));
  }

  async createUser(me: CurrentUser, sent: UserInput) {
    const b = { ...sent, ...keepUser(sent, null, me.fields.fixed("access")), email: sent.email, department: sent.department };
    const roleKeys = this.roleKeys(me, b, []);
    const roles = await this.checkRoles(roleKeys);
    this.giveOnlyMine(me, roleKeys, [], roles);
    const taken = () => new ConflictException("الإيميل ده عليه حساب قبل كده");
    if (await this.db.user.findUnique({ where: { email: b.email } })) throw taken();
    const user = await this.db.$transaction(async (tx) => {
      // client 17/12: with the company's default password set on the server, the account works at once on it (the person
      // makes his own at the first sign-in); without it, the activation email as before
      const onDefault = !!env.DEFAULT_PASSWORD;
      const u = await tx.user.create({ data: { email: b.email, phone: b.phone ?? null, otpRequired: b.otpRequired, endDate: b.endDate ?? null,
        ...(onDefault ? { status: "ACTIVE" as const, defaultPassword: true } : {}) } });
      await tx.userRole.createMany({ data: roleKeys.map((k, i) => ({ userId: u.id, roleId: roles.get(k)!.id, primary: i === 0 })) });
      // every account gets its HR file; salary and target are filled in by HR (M-05)
      await tx.employee.create({ data: { userId: u.id, ...this.employeeData(b, roles.get(roleKeys[0]!)!.label), salary: 0 } });
      await this.audit.record({ module: "access", entity: "User", entityId: u.id, action: "create", userId: me.id, after: { ...b, email: b.email } }, tx);
      return u;
    }).catch(emailTaken(taken)); // a double submit passes the check above twice: the unique email stops the second
    if (!env.DEFAULT_PASSWORD) await this.auth.sendInvite(user.id, user.email, roles.get(roleKeys[0]!)!.label);
    return this.userFor(me, user.id);
  }

  async updateUser(me: CurrentUser, id: string, sent: UserUpdate) {
    await this.guardSuperAdmin(me, id);
    const before = await this.getUser(id);
    // M-09 field permissions: what the person may not change keeps its value (the form leaves it out or sends it as shown)
    // a TL / manager left out of the save keeps its value (null clears it): a form without the field must not wipe it
    const kept = { ...sent, teamLeaderId: sent.teamLeaderId === undefined ? before.employee?.teamLeaderId ?? null : sent.teamLeaderId,
      managerId: sent.managerId === undefined ? before.employee?.managerId ?? null : sent.managerId };
    const b = wholeUser(keepUser(kept, before, me.fields.fixed("access")));
    if (!b) throw new BadRequestException("اكتب الإيميل والقسم");
    const emailChanged = b.email !== before.email;
    const roleKeys = this.roleKeys(me, b, before.roles.map((r) => r.role.key));
    const roles = await this.checkRoles(roleKeys);
    this.giveOnlyMine(me, roleKeys, before.roles.map((r) => r.role.key), roles);
    const taken = () => new ConflictException("الإيميل ده عليه حساب تاني");
    const clash = await this.db.user.findUnique({ where: { email: b.email } });
    if (clash && clash.id !== id) throw taken();
    await this.db.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: { email: b.email, phone: b.phone ?? null, otpRequired: b.otpRequired, endDate: b.endDate ?? null } });
      await tx.userRole.deleteMany({ where: { userId: id } });
      await tx.userRole.createMany({ data: roleKeys.map((k, i) => ({ userId: id, roleId: roles.get(k)!.id, primary: i === 0 })) });
      await tx.employee.update({ where: { userId: id }, data: this.employeeData(b, roles.get(roleKeys[0]!)!.label) });
      // a new email: links and codes sent to the old address stop working, and so do the account's sessions
      if (emailChanged) { await tx.authToken.deleteMany({ where: { userId: id } }); await tx.session.deleteMany({ where: { userId: id } }); }
      await this.audit.record({ module: "access", entity: "User", entityId: id, action: "update", userId: me.id, before, after: b }, tx);
      await this.keepSelfAdmin(me, tx);
    }).catch(emailTaken(taken)); // another account took the address between the check and the save
    // not activated yet: the activation link goes to the new address instead
    if (emailChanged && before.status === "INVITED") await this.auth.sendInvite(id, b.email, roles.get(roleKeys[0]!)!.label);
    const was = before.roles.map((r) => r.role.key).join(",");
    if (was !== roleKeys.join(",")) {
      const labels = roleKeys.map((k) => roles.get(k)!.label).join(" + ");
      await this.notifications.notify({ event: "access.changed", userIds: [id], text: `أدوارك اتغيرت: ${labels}` });
      await this.tellSuperAdmin(me, `أدوار ${b.name} اتغيرت: ${labels}`);
    }
    return this.userFor(me, id);
  }

  /** Disabling signs the person out everywhere at once. Their open leads and tasks then move through HandoverService, once their direct manager approves (M-09 2.2 · 7.1). */
  async setActive(me: CurrentUser, id: string, active: boolean) {
    if (id === me.id && !active) throw new BadRequestException("مينفعش توقف حسابك");
    await this.guardSuperAdmin(me, id);
    const u = await this.db.user.findUnique({ where: { id } });
    if (!u) throw new NotFoundException();
    // client 17/12: an account on the company's default password has no hash of its own and still signs in: it comes back
    // ACTIVE, not INVITED (no activation link would ever reach it)
    const back = u.passwordHash || u.defaultPassword ? "ACTIVE" : "INVITED";
    await this.db.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: active ? { status: back, endDate: null, failedLogins: 0, lockedUntil: null } : { status: "DISABLED" } });
      if (!active) { await tx.session.deleteMany({ where: { userId: id } }); await tx.authToken.deleteMany({ where: { userId: id } }); } // a live reset / invite link must not reopen it
      await this.audit.record({ module: "access", entity: "User", entityId: id, action: active ? "enable" : "disable", userId: me.id,
        before: { status: u.status }, after: { status: active ? back : "DISABLED" } }, tx);
    });
  }

  /** The lock opens by itself after 15 minutes (client 29/11); the admin can open it sooner. */
  /**
   * client 2/12: the dashboard picked for the person (null = his role's: a TL gets his team's). A company page still
   * opens only for whoever sees the whole company (domain dashboardLayout). Audited.
   */
  async setDashboard(me: CurrentUser, id: string, b: UserDashboardInput) {
    await this.guardSuperAdmin(me, id);
    await this.db.$transaction(async (tx) => {
      const before = await tx.user.findUnique({ where: { id }, select: { dashboard: true } });
      if (!before) throw new NotFoundException();
      await tx.user.update({ where: { id }, data: { dashboard: b.dashboard } });
      await this.audit.record({ module: "access", entity: "User", entityId: id, action: "update", userId: me.id, before: { dashboard: before.dashboard }, after: { dashboard: b.dashboard } }, tx);
    });
    return this.userFor(me, id);
  }

  async unlock(me: CurrentUser, id: string) {
    await this.guardSuperAdmin(me, id);
    await this.db.$transaction(async (tx) => {
      const r = await tx.user.updateMany({ where: { id, status: "ACTIVE", lockedUntil: { gt: new Date() } }, data: { lockedUntil: null, failedLogins: 0 } });
      if (!r.count) throw new BadRequestException("الحساب مش مقفول");
      await this.audit.record({ module: "access", entity: "User", entityId: id, action: "unlock", userId: me.id, before: { status: "LOCKED" }, after: { status: "ACTIVE" } }, tx);
    });
  }

  async resendInvite(me: CurrentUser, id: string) {
    await this.guardSuperAdmin(me, id);
    const u = await this.getUser(id);
    if (u.status !== "INVITED") throw new BadRequestException("الحساب متفعّل بالفعل");
    const primary = u.roles.find((r) => r.primary) ?? u.roles[0];
    await this.auth.sendInvite(id, u.email, primary?.role.label ?? "");
    await this.audit.record({ module: "access", entity: "User", entityId: id, action: "invite-resent", userId: me.id });
  }

  async sendReset(me: CurrentUser, id: string) {
    await this.guardSuperAdmin(me, id);
    const u = await this.getUser(id);
    if (!canSendReset(u.status)) throw new BadRequestException("الحساب مش متفعّل");
    await this.auth.sendReset(id, u.email);
    await this.audit.record({ module: "access", entity: "User", entityId: id, action: "reset-sent", userId: me.id });
  }

  /** The person's matrix: what their roles give, their exceptions, and the result. */
  async permissionsOf(id: string) {
    const u = await this.getUser(id);
    const roles = await this.repo.rolesByKey(u.roles.map((r) => r.role.key));
    const fromRoles = Object.fromEntries(MODULES.map((m) => [m, normalizeActions(roles.flatMap((r) => (r.permissions.find((p) => p.module === m)?.actions ?? []) as Action[]))]));
    const overrides = Object.fromEntries(u.overrides.map((o) => [o.module, o.actions]));
    const effective = Object.fromEntries(MODULES.map((m) => [m, overrides[m] ?? fromRoles[m]]));
    return { roles: u.roles.map((r) => r.role), fromRoles, overrides, effective };
  }

  /** The person's matrix as `me` sees it: `editable` says whether `me` may change it (the screen's ticks). */
  async permissionsFor(me: CurrentUser, id: string) {
    return { ...(await this.permissionsOf(id)), editable: !(await this.isProtected(me, id)) && await this.editReach(me, id) !== null };
  }

  /**
   * Who may change one person's exceptions (M-09 2.2 · 4.1): whoever has «access: edit» anyone's; the Operations
   * Head only the people under him in the org structure, and only inside his own permissions; nobody else.
   */
  private async editReach(me: CurrentUser, id: string): Promise<"all" | "team" | null> {
    if (me.grants.can("access", "edit")) return "all";
    if (!me.roles.includes(OPS_HEAD) || !me.employeeId) return null;
    const org = await this.repo.org();
    const team = teamUnder(me.employeeId, org);
    return org.some((e) => e.userId === id && team.has(e.id)) ? "team" : null;
  }

  /** An exception equal to what the roles already give is dropped, so the matrix stays honest. */
  async setOverrides(me: CurrentUser, id: string, changes: Overrides) {
    await this.guardSuperAdmin(me, id);
    const reach = await this.editReach(me, id);
    if (!reach) throw new ForbiddenException(me.roles.includes(OPS_HEAD) ? "بتعدّل صلاحيات فريقك بس" : undefined);
    const { fromRoles, effective, overrides } = await this.permissionsOf(id);
    if (reach === "team") {
      const outside = (Object.keys(changes) as ModuleKey[]).filter((m) => {
        const next = changes[m];
        return !withinOwnPermissions(me.grants, m, (effective[m] ?? []) as Action[], next === null || next === undefined ? (fromRoles[m] ?? []) : next);
      });
      if (outside.length) throw new ForbiddenException(`مش في حدود صلاحياتك: ${outside.map((m) => MODULE_LABEL[m]).join("، ")}`);
    }
    const target = await this.getUser(id);
    await this.db.$transaction(async (tx) => {
      for (const [module, actions] of Object.entries(changes)) {
        const norm = actions === null ? null : normalizeActions(actions);
        if (norm === null || norm.join() === (fromRoles[module] ?? []).join()) await tx.permissionOverride.deleteMany({ where: { userId: id, module } });
        else await tx.permissionOverride.upsert({ where: { userId_module: { userId: id, module } }, create: { userId: id, module, actions: norm }, update: { actions: norm } });
        // client 16/12: an action he loses takes his own closed parts on it along (what «open by name» closed)
        const now = norm ?? (fromRoles[module] ?? []);
        for (const a of ((effective[module] ?? []) as Action[]).filter((x) => !now.includes(x))) {
          const riding = partsRidingOn(module as ModuleKey, a);
          if (riding.length) await tx.partOverride.deleteMany({ where: { userId: id, open: false, OR: riding } });
        }
      }
      // Q50: the old value too — the modules' exceptions before the change (null = none)
      const was = Object.fromEntries(Object.keys(changes).map((m) => [m, overrides[m] ?? null]));
      await this.audit.record({ module: "access", entity: "PermissionOverride", entityId: id, action: "update", userId: me.id, before: was, after: changes }, tx);
      if (reach === "all") await this.keepSelfAdmin(me, tx); // the Operations Head never edits himself (not in his own team)
    });
    await this.tellSuperAdmin(me, `صلاحيات ${target.employee?.name ?? target.email} اتعدّلت: ${Object.keys(changes).map((m) => MODULE_LABEL[m as ModuleKey] ?? m).join("، ")}`);
    return this.permissionsFor(me, id);
  }

  /**
   * Client 14/12 · one person's fields (columns), picked on «الصلاحيات» for them only: what their roles give, their own
   * exceptions, and the result. Who may change them is who may change their buttons (editReach).
   */
  async personFields(me: CurrentUser, id: string): Promise<PersonFieldsView> {
    const u = await this.getUser(id);
    const rules = await this.db.roleFieldRule.findMany({ where: { role: { key: { in: u.roles.map((r) => r.role.key) } } }, select: { module: true, field: true, mode: true, role: { select: { key: true } } } });
    const byRole = new Map<string, Partial<Record<ModuleKey, Record<string, FieldMode>>>>(u.roles.map((r) => [r.role.key, {}]));
    for (const r of rules) (byRole.get(r.role.key)![r.module as ModuleKey] ??= {})[r.field] = r.mode as FieldMode;
    const fromRoles = mergeFieldRules([...byRole.values()] as FieldRules[]);
    const own: Partial<Record<ModuleKey, Record<string, FieldMode>>> = {};
    for (const f of await this.db.fieldOverride.findMany({ where: { userId: id } })) (own[f.module as ModuleKey] ??= {})[f.field] = f.mode as FieldMode;
    const editable = !(await this.isProtected(me, id)) && (await this.editReach(me, id)) !== null;
    return { fromRoles, own, effective: withPersonFields(fromRoles, own as FieldRules), editable };
  }

  /** Sets (or, null, drops) the person's own mode for some fields of one module; one the roles already give is dropped. Audited. */
  async setPersonFields(me: CurrentUser, id: string, b: PersonFieldsInput): Promise<PersonFieldsView> {
    await this.guardSuperAdmin(me, id);
    const reach = await this.editReach(me, id);
    if (!reach) throw new ForbiddenException(me.roles.includes(OPS_HEAD) ? "بتعدّل صلاحيات فريقك بس" : undefined);
    const { fromRoles, own, effective } = await this.personFields(me, id);
    if (reach === "team") {
      // inside his own permissions, as for the buttons and the parts: a field opens for his team no wider than for him; a
      // dropped exception (null) gives back the roles' mode, so that one is what counts
      const outside = Object.entries(b.rules).filter(([field, mode]) => !fieldWithinOwn(me.fields.mode(b.module, field), mode ?? fromRoles[b.module]?.[field] ?? "show"));
      if (outside.length) throw new ForbiddenException(`مش في حدود صلاحياتك: ${outside.map(([field]) => FIELDS[b.module]?.find((f) => f.key === field)?.label ?? field).join("، ")}`);
    }
    const creates = ((await this.permissionsOf(id)).effective[b.module] ?? []).includes("create");
    for (const [field, mode] of Object.entries(b.rules)) {
      const problem = mode ? fieldRuleProblem(b.module, field, mode, creates) : null;
      if (problem) throw new BadRequestException(problem);
    }
    const target = await this.getUser(id);
    await this.db.$transaction(async (tx) => {
      for (const [field, mode] of Object.entries(b.rules)) {
        const roles = fromRoles[b.module]?.[field] ?? "show";
        if (mode === null || mode === roles) await tx.fieldOverride.deleteMany({ where: { userId: id, module: b.module, field } });
        else await tx.fieldOverride.upsert({ where: { userId_module_field: { userId: id, module: b.module, field } }, create: { userId: id, module: b.module, field, mode }, update: { mode } });
      }
      await this.audit.record({
        module: "access", entity: "FieldOverride", entityId: id, action: "update", userId: me.id,
        before: { module: b.module, own: own[b.module] ?? {}, effective: effective[b.module] ?? {} }, after: { module: b.module, rules: b.rules },
      }, tx);
    });
    await this.tellSuperAdmin(me, `حقول ${target.employee?.name ?? target.email} في ${MODULE_LABEL[b.module] ?? b.module} اتعدّلت`);
    return this.personFields(me, id);
  }

  /* ---------------- roles ---------------- */

  async listRoles() {
    return (await this.repo.roles()).map(({ permissions, _count, ...r }) => ({
      ...r, users: _count.users, permissions: Object.fromEntries(MODULES.map((m) => [m, permissions.find((p) => p.module === m)?.actions ?? []])),
    }));
  }

  async createRole(me: CurrentUser, b: RoleInput) {
    const from = b.copyFrom ? (await this.repo.rolesByKey([b.copyFrom]))[0] : null;
    if (b.copyFrom && !from) throw new BadRequestException("الدور اللي بتنسخ منه مش موجود");
    const key = `custom-${Date.now().toString(36)}`;
    const role = await this.db.$transaction(async (tx) => {
      const r = await tx.role.create({ data: { key, label: b.label, tier: b.tier, scope: up(b.scope), behavesLike: b.behavesLike ?? from?.behavesLike ?? from?.key ?? "sales" } });
      const perms = from ? from.permissions.map((p) => ({ roleId: r.id, module: p.module, actions: p.actions })) : [{ roleId: r.id, module: "home", actions: ["view"] }];
      await tx.rolePermission.createMany({ data: perms });
      // a copy hides what the original hides; a new role starts from the defaults (2.36: the unit's owner and agent stay hidden)
      const rules = from ? from.fieldRules.map(({ module, field, mode }) => ({ module, field, mode })) : defaultFieldRules(key);
      if (rules.length) await tx.roleFieldRule.createMany({ data: rules.map((f) => ({ roleId: r.id, ...f })) });
      // client 16/12: and closes the same parts of the pages
      if (from?.partRules.length) await tx.rolePartRule.createMany({ data: from.partRules.map(({ module, part }) => ({ roleId: r.id, module, part })) });
      await this.audit.record({ module: "access", entity: "Role", entityId: r.id, action: "create", userId: me.id, after: b }, tx);
      return r;
    });
    return role;
  }

  async updateRole(me: CurrentUser, key: string, b: RoleUpdate) {
    const r = await this.role(key);
    if (key === ADMIN && !me.roles.includes(ADMIN)) throw new ForbiddenException("دور الـ Super Admin بيتعدّل من Super Admin بس");
    await this.db.$transaction(async (tx) => {
      await tx.role.update({ where: { id: r.id }, data: { ...(b.label ? { label: b.label } : {}), ...(b.tier ? { tier: b.tier } : {}), ...(b.scope ? { scope: up(b.scope) } : {}) } });
      await this.audit.record({ module: "access", entity: "Role", entityId: r.id, action: "update", userId: me.id, before: { label: r.label, tier: r.tier, scope: r.scope }, after: b }, tx);
      await this.keepSelfAdmin(me, tx);
    });
    if (b.scope && up(b.scope) !== r.scope) await this.tellSuperAdmin(me, `نطاق دور «${r.label}» اتغير`);
  }

  /** Replaces the given modules of the role's matrix (modules not sent stay as they are). */
  async setRolePermissions(me: CurrentUser, key: string, matrix: Matrix) {
    const r = await this.role(key);
    if (key === ADMIN && !me.roles.includes(ADMIN)) throw new ForbiddenException("دور الـ Super Admin بيتعدّل من Super Admin بس");
    await this.db.$transaction(async (tx) => {
      // Q50: the old value too — the role's actions in the modules sent
      const old = await tx.rolePermission.findMany({ where: { roleId: r.id, module: { in: Object.keys(matrix) } } });
      const before = Object.fromEntries(Object.keys(matrix).map((m) => [m, old.find((p) => p.module === m)?.actions ?? []]));
      for (const [module, actions] of Object.entries(matrix)) {
        const norm = normalizeActions(actions);
        await tx.rolePermission.upsert({ where: { roleId_module: { roleId: r.id, module } }, create: { roleId: r.id, module, actions: norm }, update: { actions: norm } });
        // client 16/12: an action the role loses takes its closed parts along: switched on again, it opens with all of them
        for (const a of ((before[module] ?? []) as Action[]).filter((x) => !norm.includes(x))) {
          const riding = partsRidingOn(module as ModuleKey, a);
          if (riding.length) await tx.rolePartRule.deleteMany({ where: { roleId: r.id, OR: riding } });
        }
      }
      await this.audit.record({ module: "access", entity: "Role", entityId: r.id, action: "permissions", userId: me.id, before, after: matrix }, tx);
      await this.keepSelfAdmin(me, tx);
    });
    await this.tellSuperAdmin(me, `صلاحيات دور «${r.label}» اتعدّلت: ${Object.keys(matrix).map((m) => MODULE_LABEL[m as ModuleKey] ?? m).join("، ")}`);
  }

  /** M-09 field permissions: the role's «read» / «hide» fields, module by module (no entry = shown). */
  async roleFields(key: string): Promise<FieldRules> {
    const r = await this.role(key);
    const out: Partial<Record<ModuleKey, Record<string, FieldMode>>> = {};
    for (const f of await this.db.roleFieldRule.findMany({ where: { roleId: r.id } })) (out[f.module as ModuleKey] ??= {})[f.field] = f.mode as FieldMode;
    return out;
  }

  /**
   * Replaces one module's field rules for the role. A rule the catalog refuses (the unit's identity, a field the role's
   * create form needs) stops the whole change; the Super Admin's role is the Super Admin's, like its matrix.
   */
  async setRoleFields(me: CurrentUser, key: string, b: RoleFieldsInput) {
    const r = await this.role(key);
    if (key === ADMIN && !me.roles.includes(ADMIN)) throw new ForbiddenException("دور الـ Super Admin بيتعدّل من Super Admin بس");
    const creates = (await this.db.rolePermission.findUnique({ where: { roleId_module: { roleId: r.id, module: b.module } } }))?.actions.includes("create") ?? false;
    for (const [field, mode] of Object.entries(b.rules)) {
      const problem = fieldRuleProblem(b.module, field, mode, creates);
      if (problem) throw new BadRequestException(problem);
    }
    const next = Object.entries(b.rules).filter(([, mode]) => mode !== "show");
    await this.db.$transaction(async (tx) => {
      const before = await tx.roleFieldRule.findMany({ where: { roleId: r.id, module: b.module } });
      await tx.roleFieldRule.deleteMany({ where: { roleId: r.id, module: b.module } });
      if (next.length) await tx.roleFieldRule.createMany({ data: next.map(([field, mode]) => ({ roleId: r.id, module: b.module, field, mode })) });
      await this.audit.record({
        module: "access", entity: "Role", entityId: r.id, action: "fields", userId: me.id,
        before: { module: b.module, rules: Object.fromEntries(before.map((f) => [f.field, f.mode])) }, after: { module: b.module, rules: Object.fromEntries(next) },
      }, tx);
    });
    await this.tellSuperAdmin(me, `حقول دور «${r.label}» في ${MODULE_LABEL[b.module] ?? b.module} اتعدّلت`);
  }

  /* ---------------- the pages' parts (client 16/12) ---------------- */

  /** The role's closed parts, module by module (a part not listed is open with its action). */
  async roleParts(key: string): Promise<RolePartsView> {
    const r = await this.role(key);
    const closed: Partial<Record<string, string[]>> = {};
    for (const p of await this.db.rolePartRule.findMany({ where: { roleId: r.id } })) (closed[p.module] ??= []).push(p.part);
    return { closed };
  }

  /**
   * Opens or closes parts of one page for the role. A part opened while its action is closed opens the action with that
   * part alone: every other part riding on the newly opened action starts closed (Nancy 16/12 «كل حاجة متفصلة»).
   * The Super Admin's role is the Super Admin's; nobody closes their own way into «الصلاحيات».
   */
  async setRoleParts(me: CurrentUser, key: string, b: RolePartsInput) {
    const r = await this.role(key);
    if (key === ADMIN && !me.roles.includes(ADMIN)) throw new ForbiddenException("دور الـ Super Admin بيتعدّل من Super Admin بس");
    const unknown = Object.keys(b.parts).filter((k) => !partDef(b.module, k));
    if (unknown.length) throw new BadRequestException(`أجزاء مش معروفة: ${unknown.join("، ")}`);
    await this.db.$transaction(async (tx) => {
      const perms = new Map((await tx.rolePermission.findMany({ where: { roleId: r.id } })).map((p) => [p.module, p.actions as Action[]]));
      const before = (await tx.rolePartRule.findMany({ where: { roleId: r.id, module: b.module } })).map((p) => p.part);
      const opened = new Set<string>(); // «module.action» newly given to the role by this change
      for (const [part, open] of Object.entries(b.parts)) {
        const need = partNeeds(b.module, partDef(b.module, part)!);
        const has = (perms.get(need.module) ?? []).includes(need.action);
        if (open && !has) {
          const was = perms.get(need.module) ?? [];
          const next = normalizeActions([...was, need.action]);
          for (const a of next.filter((x) => !was.includes(x))) opened.add(`${need.module}.${a}`);
          perms.set(need.module, next);
          await tx.rolePermission.upsert({ where: { roleId_module: { roleId: r.id, module: need.module } }, create: { roleId: r.id, module: need.module, actions: next }, update: { actions: next } });
        }
      }
      // by name: what rides on a newly opened action starts closed, except what this change opens
      const closeIds = new Map<string, { module: string; part: string }>();
      for (const m of MODULES) for (const p of PARTS[m]) {
        const need = partNeeds(m, p);
        if (opened.has(`${need.module}.${need.action}`) && !(m === b.module && b.parts[p.key] === true)) closeIds.set(`${m}.${p.key}`, { module: m, part: p.key });
      }
      for (const [part, open] of Object.entries(b.parts)) if (!open) closeIds.set(`${b.module}.${part}`, { module: b.module, part });
      const reopen = Object.entries(b.parts).filter(([, open]) => open).map(([part]) => part);
      if (reopen.length) await tx.rolePartRule.deleteMany({ where: { roleId: r.id, module: b.module, part: { in: reopen } } });
      if (closeIds.size) await tx.rolePartRule.createMany({ data: [...closeIds.values()].map((c) => ({ roleId: r.id, ...c })), skipDuplicates: true });
      await this.audit.record({
        module: "access", entity: "Role", entityId: r.id, action: "parts", userId: me.id,
        before: { module: b.module, closed: before }, after: { module: b.module, parts: b.parts, actionsOpened: [...opened] },
      }, tx);
      await this.keepSelfAdmin(me, tx);
    });
    await this.tellSuperAdmin(me, `أجزاء صفحة ${MODULE_LABEL[b.module] ?? b.module} لدور «${r.label}» اتعدّلت`);
  }

  /** One person's parts: what their roles open, their own exceptions, the open result, and whether `me` may change them. */
  async personParts(me: CurrentUser, id: string): Promise<PersonPartsView> {
    await this.getUser(id);
    const [withOwn, rolesOnly, own] = await Promise.all([this.grants.currentUser(id), this.grants.currentUser(id, this.db, { ownParts: false }), this.db.partOverride.findMany({ where: { userId: id } })]);
    const opens = (u: CurrentUser) => Object.fromEntries(MODULES.map((m) => [m, u.parts.openIn(m)]));
    const mine: Partial<Record<string, Record<string, boolean>>> = {};
    for (const o of own) (mine[o.module] ??= {})[o.part] = o.open;
    const editable = !(await this.isProtected(me, id)) && (await this.editReach(me, id)) !== null;
    return { fromRoles: opens(rolesOnly), own: mine, effective: opens(withOwn), editable };
  }

  /**
   * Sets (or, null, drops) the person's own exception on parts of one page; one equal to what the roles give is dropped.
   * A part opened while the person's action is closed opens the action for them (their exception) with that part alone.
   * The Operations Head reaches his team only, inside what is open for himself (M-09 2.2 · 4.1). Audited.
   */
  async setPersonParts(me: CurrentUser, id: string, b: PersonPartsInput): Promise<PersonPartsView> {
    await this.guardSuperAdmin(me, id);
    const reach = await this.editReach(me, id);
    if (!reach) throw new ForbiddenException(me.roles.includes(OPS_HEAD) ? "بتعدّل صلاحيات فريقك بس" : undefined);
    const unknown = Object.keys(b.parts).filter((k) => !partDef(b.module, k));
    if (unknown.length) throw new BadRequestException(`أجزاء مش معروفة: ${unknown.join("، ")}`);
    if (reach === "team") {
      const outside = Object.keys(b.parts).filter((k) => !me.parts.open(b.module, k));
      if (outside.length) throw new ForbiddenException(`مش في حدود صلاحياتك: ${outside.map((k) => partDef(b.module, k)!.ar).join("، ")}`);
    }
    const target = await this.getUser(id);
    const view = await this.personParts(me, id);
    const { effective: actions } = await this.permissionsOf(id);
    await this.db.$transaction(async (tx) => {
      const opened = new Set<string>();
      for (const [part, open] of Object.entries(b.parts)) {
        const need = partNeeds(b.module, partDef(b.module, part)!);
        const was = (actions[need.module] ?? []) as Action[];
        if (open && !was.includes(need.action)) {
          const next = normalizeActions([...was, need.action]);
          for (const a of next.filter((x) => !was.includes(x))) opened.add(`${need.module}.${a}`);
          actions[need.module] = next;
          await tx.permissionOverride.upsert({ where: { userId_module: { userId: id, module: need.module } }, create: { userId: id, module: need.module, actions: next }, update: { actions: next } });
        }
      }
      const set = async (module: string, part: string, open: boolean | null) => {
        const roles = (view.fromRoles[module] ?? []).includes(part);
        if (open === null || (open === roles && !opened.size)) await tx.partOverride.deleteMany({ where: { userId: id, module, part } });
        else await tx.partOverride.upsert({ where: { userId_module_part: { userId: id, module, part } }, create: { userId: id, module, part, open }, update: { open } });
      };
      for (const m of MODULES) for (const p of PARTS[m]) {
        const need = partNeeds(m, p);
        if (opened.has(`${need.module}.${need.action}`) && !(m === b.module && b.parts[p.key] === true)) await set(m, p.key, false);
      }
      for (const [part, open] of Object.entries(b.parts)) await set(b.module, part, open);
      await this.audit.record({
        module: "access", entity: "PartOverride", entityId: id, action: "update", userId: me.id,
        before: { module: b.module, own: view.own[b.module] ?? {} }, after: { module: b.module, parts: b.parts, actionsOpened: [...opened] },
      }, tx);
      if (reach === "all") await this.keepSelfAdmin(me, tx);
    });
    await this.tellSuperAdmin(me, `أجزاء صفحة ${MODULE_LABEL[b.module] ?? b.module} لـ ${target.employee?.name ?? target.email} اتعدّلت`);
    return this.personParts(me, id);
  }

  async deleteRole(me: CurrentUser, key: string) {
    const r = await this.role(key);
    if (r.builtIn) throw new BadRequestException("ده دور أساسي من الركوايرمنتس، مينفعش يتمسح");
    if (await this.db.userRole.count({ where: { roleId: r.id } })) throw new BadRequestException("فيه ناس على الدور ده · انقلهم لدور تاني الأول");
    await this.db.$transaction(async (tx) => {
      await tx.role.delete({ where: { id: r.id } });
      await this.audit.record({ module: "access", entity: "Role", entityId: r.id, action: "delete", userId: me.id, before: { key, label: r.label } }, tx);
    });
  }

  /* ---------------- audit log ---------------- */

  async auditLog(me: CurrentUser, f: AuditFilters) {
    const [items, total] = await this.repo.audit(f, seenModules(me));
    // BigInt ids don't serialise to JSON
    return { items: items.map((x) => ({ ...seenRecord(me, x), id: x.id.toString() })), total, page: f.page, pageSize: f.pageSize };
  }

  /** The filtered log for the Excel export (Q0.11 · M-09 6.1), with names; the export itself is audited. */
  async auditForExport(me: CurrentUser, f: AuditFilters) {
    const [rows, people] = await Promise.all([this.repo.allAudit(f, EXPORT_LIMIT, seenModules(me)), this.repo.names()]);
    const name = new Map(people.map((p) => [p.userId, p.name]));
    await this.audit.record({ module: "access", entity: "AuditLog", entityId: "export", action: "export", userId: me.id, after: { filters: f, rows: rows.length } });
    return rows.map((x) => ({ ...seenRecord(me, x), who: x.userId ? name.get(x.userId) ?? x.userId : "السيستم", on: x.entity === "User" ? name.get(x.entityId) ?? x.entityId : x.entityId }));
  }

  /**
   * «مين عنده أنهي صلاحية» (M-09 6.1): every account that isn't stopped, with what it can do in each module —
   * its roles together plus its own exceptions (3.2), the same rule the API checks on every call.
   */
  async permissionsReport(me: CurrentUser) {
    const hidden = me.fields.hidden("access"); // M-09 field permissions: a hidden field never leaves the API
    const users = await this.repo.permissionHolders();
    await this.audit.record({ module: "access", entity: "User", entityId: "permissions-report", action: "export", userId: me.id, after: { rows: users.length } });
    return users.map((u) => {
      const grants = effectiveGrants(
        u.roles.map(({ role }) => ({ scope: role.scope.toLowerCase() as DataScope, modules: Object.fromEntries(role.permissions.map((p) => [p.module, p.actions as Action[]])) })),
        Object.fromEntries(u.overrides.map((o) => [o.module, o.actions as Action[]])),
      );
      return {
        name: u.employee?.name ?? (hidden.has("email") ? "" : u.email), email: hidden.has("email") ? "" : u.email, department: hidden.has("department") ? "" : u.employee?.department ?? "", status: u.status,
        roles: u.roles.map((r) => r.role.label).join(" + "), scope: grants.scope,
        overrides: u.overrides.map((o) => MODULE_LABEL[o.module as ModuleKey] ?? o.module).join("، "),
        modules: Object.fromEntries(MODULES.map((m) => [m, ACTIONS.filter((a) => grants.can(m, a)).map((a) => ACTION_LABEL[a]).join(" · ")])) as Record<ModuleKey, string>,
      };
    });
  }

  /* ---------------- helpers ---------------- */

  private async role(key: string) {
    const r = await this.db.role.findUnique({ where: { key } });
    if (!r) throw new NotFoundException();
    return r;
  }

  /** Primary first, no duplicates; the Super Admin role can only be added or removed by a Super Admin. */
  private roleKeys(me: CurrentUser, b: UserInput, had: string[]) {
    const keys = [...new Set([b.role, ...b.extraRoles])];
    if ((keys.includes(ADMIN) !== had.includes(ADMIN)) && !me.roles.includes(ADMIN)) throw new ForbiddenException("دور الـ Super Admin بيتدّى ويتشال من Super Admin بس");
    return keys;
  }

  /**
   * M-09 4.1: HR adds accounts but may not change permissions, so a role given to someone may hold on «الأدوار والصلاحيات»
   * only what the giver holds — else HR makes an Office Manager account for an address she controls and has it all.
   */
  private giveOnlyMine(me: CurrentUser, keys: string[], had: string[], roles: Map<string, { label: string; permissions: { module: string; actions: string[] }[] }>) {
    const over = keys.filter((k) => !had.includes(k)).map((k) => roles.get(k)!)
      .filter((r) => !withinOwnPermissions(me.grants, "access", [], (r.permissions.find((p) => p.module === "access")?.actions ?? []) as Action[]));
    if (over.length) throw new ForbiddenException(`مش في حدود صلاحياتك: ${over.map((r) => `«${r.label}»`).join("، ")} بيعدّل في الصلاحيات`);
  }

  /** A Super Admin's account, and `me` isn't one. */
  private async isProtected(me: CurrentUser, id: string) {
    return !me.roles.includes(ADMIN) && (await this.db.userRole.count({ where: { userId: id, role: { key: ADMIN } } })) > 0;
  }

  /**
   * M-09: every write to a Super Admin's account (email, OTP, status, unlock, invite, reset, exceptions) is a Super
   * Admin's — otherwise «access: edit» could change his email and «نسيت الباسورد» would take the account over.
   */
  private async guardSuperAdmin(me: CurrentUser, id: string) {
    if (await this.isProtected(me, id)) throw new ForbiddenException("حساب الـ Super Admin بيتعدّل من Super Admin بس");
  }

  private async checkRoles(keys: string[]) {
    const roles = new Map((await this.repo.rolesByKey(keys)).map((r) => [r.key, r]));
    const missing = keys.filter((k) => !roles.has(k));
    if (missing.length) throw new BadRequestException(`أدوار مش موجودة: ${missing.join(", ")}`);
    return roles;
  }

  /** The direct manager is the one chosen, else the TL; when neither is sent, an edit keeps the current one (M-09 7.2). */
  private employeeData(b: UserInput, jobTitle: string) {
    return { name: b.name, department: b.department, jobTitle, teamLeaderId: b.teamLeaderId ?? null, managerId: b.managerId ?? b.teamLeaderId ?? undefined };
  }

  /** M-09 6.1: the Super Admin hears of every permission change (after it's saved, like every notification). */
  private tellSuperAdmin(me: CurrentUser, text: string) {
    return this.notifications.notify({ event: "access.permissions", link: "/access", text: `${text} · بواسطة ${me.name}` });
  }

  /** Runs inside the transaction: if the change would take «edit permissions» away from whoever made it, roll back. */
  private async keepSelfAdmin(me: CurrentUser, tx: Tx) {
    const after = await this.grants.currentUser(me.id, tx);
    // client 16/12: nor close their own way to it (the roles tab and its edit button)
    if (!keepsAccessAdmin(after.grants) || !after.parts.open("access", "tabRoles") || !after.parts.open("access", "btnRoleEdit")) throw new ForbiddenException("مينفعش تشيل من نفسك صلاحية تعديل الصلاحيات");
  }
}

/**
 * The Audit Log reaches only the modules the reader may open (M-09 4.1: the Operations Head and HR don't see finance),
 * except for the Super Admin and the Office Manager, who see all of it (client 29/11 «كله»). null = every row.
 * A list of what he may see, not of what he may not: a row written under a name outside MODULES isn't shown by default.
 * Today that is «files» (uploads, core/files): its row names the file but not the page it belongs to (an HR paper, a
 * purchase invoice, a unit's photo), so only a reader who opens every module sees it.
 */
const seenModules = (me: CurrentUser): string[] | null => {
  if (readsWholeAuditLog(me.roles)) return null;
  const open = MODULES.filter((m) => me.grants.can(m, "view"));
  return open.length === MODULES.length ? null : open;
};
/** …and a record's before / after lose the fields hidden from the reader in its module (M-09 field permissions). */
function seenRecord<T extends { module: string; before: unknown; after: unknown }>(me: CurrentUser, x: T): T {
  if (readsWholeAuditLog(me.roles)) return x;
  const hidden = (MODULES as readonly string[]).includes(x.module) ? me.fields.hidden(x.module as ModuleKey) : new Set<string>();
  return hidden.size ? { ...x, before: withoutFields(x.before, hidden), after: withoutFields(x.after, hidden) } : x;
}

const up = (s: string) => s.toUpperCase() as "OWN" | "TEAM" | "DEPT" | "ALL";
/** The unique email (P2002) caught what the check before the transaction let through: the same 409, not a 500. */
const emailTaken = (taken: () => Error) => (e: unknown): never => {
  if ((e as { code?: unknown } | null)?.code === "P2002") throw taken();
  throw e;
};
