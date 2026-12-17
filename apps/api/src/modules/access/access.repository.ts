import { Inject, Injectable } from "@nestjs/common";
import type { Prisma, PrismaClient } from "@places/db";
import type { AuditFilters, UserFilters, UserStatus } from "@places/contracts";
import { dayStart, isLocked } from "@places/domain";
import { PRISMA } from "../../core/database/database.module";

const USER_ROW = {
  id: true, email: true, phone: true, status: true, otpRequired: true, lastLoginAt: true, endDate: true, failedLogins: true, lockedUntil: true, dashboard: true,
  roles: { select: { primary: true, role: { select: { key: true, label: true } } } },
  employee: { select: { id: true, name: true, department: true, jobTitle: true, team: true, teamLeaderId: true, managerId: true } },
  _count: { select: { overrides: true } },
} satisfies Prisma.UserSelect;

/** Reads for M-09. Writes happen in the service, inside transactions that also write the audit trail. */
@Injectable()
export class AccessRepository {
  constructor(@Inject(PRISMA) private readonly db: PrismaClient) {}

  /** `hidden`: the fields the person may not see (M-09), so the search doesn't match on them. */
  listUsers(f: UserFilters, hidden: ReadonlySet<string> = new Set()) {
    const where = userWhere(f, hidden);
    return this.db.$transaction([
      this.db.user.findMany({ where, select: USER_ROW, orderBy: { employee: { name: "asc" } }, skip: (f.page - 1) * f.pageSize, take: f.pageSize }),
      this.db.user.count({ where }),
    ]).then(([rows, total]) => [rows.map(withLock), total] as const);
  }

  /** Same filters, every row (the Excel export), capped by the caller. */
  async allUsers(f: UserFilters, take: number, hidden: ReadonlySet<string> = new Set()) {
    return (await this.db.user.findMany({ where: userWhere(f, hidden), select: USER_ROW, orderBy: { employee: { name: "asc" } }, take })).map(withLock);
  }

  /** Accounts per stored status, plus how many active ones sit in a 15-minute lock right now. */
  statusCounts() {
    return this.db.$transaction([
      this.db.user.groupBy({ by: ["status"], _count: { _all: true }, orderBy: { status: "asc" } }),
      this.db.user.count({ where: lockedNow() }),
    ]);
  }

  departments() {
    return this.db.employee.findMany({ distinct: ["department"], select: { department: true }, orderBy: { department: "asc" } });
  }

  async user(id: string) {
    const u = await this.db.user.findUnique({ where: { id }, select: { ...USER_ROW, overrides: { select: { module: true, actions: true } } } });
    return u && withLock(u);
  }

  roles() {
    return this.db.role.findMany({ include: { permissions: true, _count: { select: { users: true } } }, orderBy: [{ builtIn: "desc" }, { createdAt: "asc" }] });
  }

  rolesByKey(keys: string[]) {
    return this.db.role.findMany({ where: { key: { in: keys } }, include: { permissions: true, fieldRules: true, partRules: true } });
  }

  /** `seen`: the modules whose records the reader may see (null = all of them). */
  audit(f: AuditFilters, seen: string[] | null) {
    const where = auditWhere(f, seen);
    return this.db.$transaction([
      this.db.auditLog.findMany({ where, orderBy: { at: "desc" }, skip: (f.page - 1) * f.pageSize, take: f.pageSize }),
      this.db.auditLog.count({ where }),
    ]);
  }

  /** Same filters, every row (the Excel export), capped by the caller. */
  allAudit(f: AuditFilters, take: number, seen: string[] | null) {
    return this.db.auditLog.findMany({ where: auditWhere(f, seen), orderBy: { at: "desc" }, take });
  }

  /** Who each account is, for the log's «مين» and «على» columns. */
  names() {
    return this.db.employee.findMany({ select: { userId: true, name: true } });
  }

  /** The org structure (M-09 7.2), for «his team». */
  org() {
    return this.db.employee.findMany({ select: { id: true, userId: true, managerId: true } });
  }

  /** «مين عنده أنهي صلاحية»: everyone who can sign in or is about to, with their roles' matrices and exceptions. */
  permissionHolders() {
    return this.db.user.findMany({
      where: { status: { not: "DISABLED" } },
      select: {
        id: true, email: true, status: true, overrides: { select: { module: true, actions: true } },
        employee: { select: { name: true, department: true } },
        roles: { orderBy: { primary: "desc" }, select: { role: { select: { label: true, scope: true, permissions: { select: { module: true, actions: true } } } } } },
      },
      orderBy: { employee: { name: "asc" } },
    });
  }
}

const auditWhere = (f: AuditFilters, seen: string[] | null): Prisma.AuditLogWhereInput => ({
  module: { ...(f.module ? { equals: f.module } : {}), ...(seen ? { in: seen } : {}) },
  ...(f.entityId ? { entityId: f.entityId } : {}),
  ...(f.userId ? { userId: f.userId } : {}),
  // Cairo calendar days: from the start of `from` to the end of `to`
  ...(f.from || f.to ? { at: { ...(f.from ? { gte: dayStart(f.from) } : {}), ...(f.to ? { lt: dayStart(nextDay(f.to)) } : {}) } } : {}),
});
const nextDay = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);

/**
 * Client 29/11: a lock is a time (`lockedUntil`), not a status, and opens by itself after 15 minutes. The screens
 * still show it as «مقفول» while it lasts.
 */
const lockedNow = (): Prisma.UserWhereInput => ({ status: "ACTIVE", lockedUntil: { gt: new Date() } });
const withLock = <U extends { status: UserStatus; lockedUntil: Date | null }>(u: U): U =>
  u.status === "ACTIVE" && isLocked(u.lockedUntil, new Date()) ? { ...u, status: "LOCKED" } : u;

const userWhere = (f: UserFilters, hidden: ReadonlySet<string>): Prisma.UserWhereInput => ({
  AND: [
    f.status === "LOCKED" ? lockedNow() : f.status === "ACTIVE" ? { status: "ACTIVE", NOT: lockedNow() } : f.status ? { status: f.status } : {},
    f.role ? { roles: { some: { role: { key: f.role } } } } : {},
    f.department ? { employee: { department: { equals: f.department, mode: "insensitive" } } } : {},
    f.q ? { OR: searchText(f.q, hidden) } : {},
  ],
});

/** M-09 5.2: name, email, mobile or department. A mobile typed with spaces or dashes still matches its digits. */
const searchText = (q: string, hidden: ReadonlySet<string>): Prisma.UserWhereInput[] => {
  const digits = q.replace(/\D/g, "");
  const phone: Prisma.UserWhereInput[] = hidden.has("phone") ? [] : [{ phone: { contains: q } }, ...(digits.length >= 3 && digits !== q ? [{ phone: { contains: digits } }] : [])];
  return [
    ...(hidden.has("email") ? [] : [{ email: { contains: q, mode: "insensitive" } } satisfies Prisma.UserWhereInput]),
    ...phone,
    { employee: { name: { contains: q, mode: "insensitive" } } },
    ...(hidden.has("department") ? [] : [{ employee: { department: { contains: q, mode: "insensitive" } } } satisfies Prisma.UserWhereInput]),
  ];
};
