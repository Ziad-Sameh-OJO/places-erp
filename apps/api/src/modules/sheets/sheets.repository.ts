import { Inject, Injectable } from "@nestjs/common";
import type { Prisma, PrismaClient } from "@places/db";
import { PRISMA } from "../../core/database/database.module";
import { SHEET_FIXED_KEYS } from "@places/domain";

export const COLUMN = { id: true, name: true, type: true, fixed: true, dueKind: true, amountColumnId: true, repeat: true, alertDays: true, profitRole: true } as const;
const fixedRank = (k: string | null) => (k ? (SHEET_FIXED_KEYS as readonly string[]).indexOf(k) : SHEET_FIXED_KEYS.length);
export const ROW = { id: true, cells: true } as const;
/** The Company Profile's and the Availability's versions are File rows on one record each, keyed by SHEET_FILES
 * (client 29/11: one file, newest wins). */
export const PROFILE = { entity: "SheetProfile" } as const;

/** «Seats»: data access only. */
@Injectable()
export class SheetsRepository {
  constructor(@Inject(PRISMA) readonly db: PrismaClient) {}

  columns(tx: Pick<PrismaClient, "sheetColumn"> = this.db) {
    // the fixed columns first, in SHEET_FIXED_KEYS' order, whatever their position (client 2/12); then the accountant's
    return tx.sheetColumn.findMany({ select: COLUMN, orderBy: [{ position: "asc" }, { createdAt: "asc" }] })
      .then((cols) => cols.sort((a, b) => fixedRank(a.fixed) - fixedRank(b.fixed)));
  }
  column(tx: Pick<PrismaClient, "sheetColumn">, id: string) {
    return tx.sheetColumn.findUnique({ where: { id }, select: { ...COLUMN, position: true } });
  }
  rows() {
    return this.db.sheetRow.findMany({ select: ROW, orderBy: [{ position: "asc" }, { createdAt: "asc" }] });
  }
  row(tx: Pick<PrismaClient, "sheetRow">, id: string) {
    return tx.sheetRow.findUnique({ where: { id }, select: ROW });
  }
  /** Holds the row to the end of the transaction: its cells are one JSON, so two edits on it take turns instead of one losing the other's value. */
  lockRow(tx: Prisma.TransactionClient, id: string) {
    return tx.$queryRaw`SELECT 1 FROM ops."SheetRow" WHERE id = ${id} FOR UPDATE`;
  }
  /** The next place at the end of the columns / rows. */
  async nextColumn(tx: Prisma.TransactionClient) {
    return ((await tx.sheetColumn.aggregate({ _max: { position: true } }))._max.position ?? 0) + 1;
  }
  async nextRow(tx: Prisma.TransactionClient) {
    return ((await tx.sheetRow.aggregate({ _max: { position: true } }))._max.position ?? 0) + 1;
  }

  folders() {
    return this.db.sheetFolder.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } });
  }
  folder(tx: Pick<PrismaClient, "sheetFolder">, id: string) {
    return tx.sheetFolder.findUnique({ where: { id }, select: { id: true, name: true } });
  }
  /** Files per folder, for the folder cards. */
  fileCounts() {
    return this.db.file.groupBy({ by: ["entityId"], where: { entity: "SheetFolder", status: "READY" }, _count: true })
      .then((rows) => new Map(rows.map((r) => [r.entityId, r._count])));
  }
  countFiles(tx: Pick<PrismaClient, "file">, folderId: string) {
    return tx.file.count({ where: { entity: "SheetFolder", entityId: folderId } });
  }
  profileVersions() {
    return this.db.file.count({ where: { ...PROFILE, entityId: "company", status: "READY" } });
  }

  /** Names by access.User id (who uploaded). */
  names(userIds: string[]) {
    return this.db.employee.findMany({ where: { userId: { in: userIds } }, select: { userId: true, name: true } })
      .then((rows) => new Map(rows.map((r) => [r.userId, r.name])));
  }
}
