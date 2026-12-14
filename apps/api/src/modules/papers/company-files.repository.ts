import { Inject, Injectable } from "@nestjs/common";
import type { Prisma, PrismaClient } from "@places/db";
import { PRISMA } from "../../core/database/database.module";

const ROW = {
  id: true, title: true, fileId: true, everyone: true, roles: true, userIds: true, createdById: true, createdAt: true,
} as const satisfies Prisma.CompanyFileSelect;

/** Prisma only. client 14/12 «ملفات الشركة». */
@Injectable()
export class CompanyFilesRepository {
  constructor(@Inject(PRISMA) readonly db: PrismaClient) {}

  /** `audience` = the reader's own filter (null = a keeper: every file) — in the query, never filtered afterwards. */
  list(audience: { userId: string; roles: string[] } | null) {
    const where: Prisma.CompanyFileWhereInput = { archivedAt: null, ...(audience ? { OR: [{ everyone: true }, { userIds: { has: audience.userId } }, { roles: { hasSome: audience.roles } }] } : {}) };
    return this.db.companyFile.findMany({ where, select: ROW, orderBy: { createdAt: "desc" }, take: 500 });
  }

  find(id: string, tx: Prisma.TransactionClient = this.db) {
    return tx.companyFile.findFirst({ where: { id, archivedAt: null }, select: ROW });
  }

  files(ids: string[]) {
    return this.db.file.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, mime: true, size: true } });
  }

  names(userIds: string[]) {
    return this.db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, employee: { select: { name: true } } } });
  }

  roles() {
    return this.db.role.findMany({ select: { key: true, label: true }, orderBy: { label: "asc" } });
  }

  people() {
    return this.db.user.findMany({
      where: { status: "ACTIVE", employee: { isNot: null } },
      select: { id: true, employee: { select: { name: true } }, roles: { select: { primary: true, role: { select: { label: true } } } } },
      orderBy: { employee: { name: "asc" } },
    });
  }

  /** The active people a new file goes to (for the notification). */
  audienceUsers(a: { everyone: boolean; roles: string[]; userIds: string[] }) {
    return this.db.user.findMany({
      where: { status: "ACTIVE", ...(a.everyone ? {} : { OR: [{ id: { in: a.userIds } }, { roles: { some: { role: { key: { in: a.roles } } } } }] }) },
      select: { id: true },
    });
  }
}
