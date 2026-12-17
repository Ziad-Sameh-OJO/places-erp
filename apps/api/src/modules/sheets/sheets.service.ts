import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { SHEET_CELL, type FolderInput, type SeatDueView, type SeatProfitSums, type SeatProfitView, type SheetCellInput, type SheetColumnDue, type SheetColumnInput, type SheetColumnView, type SheetFileView, type SheetFolderView, type SheetGrid, type SheetProfileView, type SheetRowView } from "@places/contracts";
import { SEAT_PROFIT_ROLE_LABELS, SEAT_PROFIT_ROLE_TYPE, SHEET_FILES, localDate, periodMonths, quarterOfDay, seatRowLabel, seatTotals, seatsDue, seatsProfit, toDecimal, type SeatDueKind, type SeatProfitRole, type SeatRepeat, type SheetCellType, type SheetFileKey, type SheetFixedKey } from "@places/domain";
import { AuditService } from "../../core/audit/audit.service";
import { FilesService } from "../../core/files/files.service";
import type { CurrentUser } from "../../core/auth/current-user.decorator";
import { COLUMN, PROFILE, ROW, SheetsRepository } from "./sheets.repository";

const NO_COLUMN = "العمود ده مش موجود";
const NO_ROW = "الصف ده مش موجود";
const NO_FOLDER = "الفولدر مش موجود";
const NO_FILE = "الملف مش موجود";
const FOLDER = "SheetFolder";
const ACCOUNTS = "sheets_accounts";

const FIXED = "العمود ده ثابت · مينفعش يتمسح أو يتغير اسمه";
type ColumnRow = { id: string; name: string; type: string; fixed: string | null; dueKind: string | null; amountColumnId: string | null; repeat: string | null; alertDays: number | null; profitRole: string | null };
const dueOf = (c: ColumnRow): SheetColumnDue | null =>
  c.dueKind ? { kind: c.dueKind as SeatDueKind, amountColumnId: c.amountColumnId, repeat: c.repeat as SeatRepeat | null, alertDays: c.alertDays } : null;
const columnView = (c: ColumnRow): SheetColumnView =>
  ({ id: c.id, name: c.name, type: c.type as SheetCellType, fixed: c.fixed as SheetFixedKey | null, due: dueOf(c), profitRole: c.profitRole as SeatProfitRole | null });
const sums = (rows: readonly { gross: number; net: number }[]): SeatProfitSums =>
  ({ gross: toDecimal(rows.reduce((s, r) => s + r.gross, 0)), net: toDecimal(rows.reduce((s, r) => s + r.net, 0)) });
const rowView = (r: { id: string; cells: unknown }): SheetRowView => ({ id: r.id, cells: (r.cells ?? {}) as Record<string, string> });

/**
 * «Seats» (client 29/11): a page on its own, tied to nothing else, in three parts each opened from the M-09 matrix
 * (sheets_accounts, sheets_folders, sheets_profile). Everything is company-wide: whoever has a part sees all of it.
 * Every change is audited in its own transaction under its part's module.
 */
@Injectable()
export class SheetsService {
  constructor(private readonly repo: SheetsRepository, private readonly files: FilesService, private readonly audit: AuditService) {}

  // ── «الحسابات»: the accountant's free grid (client 29/11: his own columns and rows, nothing calculated) ──

  async grid(): Promise<SheetGrid> {
    const [columns, rows] = await Promise.all([this.repo.columns(), this.repo.rows()]);
    return { columns: columns.map(columnView), rows: rows.map(rowView) };
  }

  /** client 2/12 «Seats» on the owners' dashboard: the fixed «المساحة» added up, and by the fixed «الحالة». */
  async seats() {
    const [columns, rows] = await Promise.all([this.repo.columns(), this.repo.rows()]);
    const space = columns.find((c) => c.fixed === "space")?.id, status = columns.find((c) => c.fixed === "status")?.id;
    return seatTotals(rows.map((r) => rowView(r).cells).map((c) => ({ space: space && c[space], status: status && c[status] })));
  }

  /** finance, client 2/12 «مواعيد Seats»: what's coming up in the sheet today (Cairo), for the Places dashboard. */
  async due(now = new Date()): Promise<SeatDueView[]> {
    const grid = await this.grid();
    return seatsDue(grid.columns.map((c) => ({ ...c, ...c.due, dueKind: c.due?.kind ?? null })), grid.rows, localDate(now));
  }

  /** What a date column means for the alerts (or null to clear it); the amount must be a number column. Audited. */
  setColumnDue(me: CurrentUser, id: string, due: SheetColumnDue | null): Promise<SheetColumnView> {
    return this.repo.db.$transaction(async (tx) => {
      const before = await this.repo.column(tx, id);
      if (!before) throw new NotFoundException(NO_COLUMN);
      if (before.type !== "date") throw new BadRequestException("الإعدادات دي لعمود تاريخ بس");
      if (due?.amountColumnId && (await this.repo.column(tx, due.amountColumnId))?.type !== "number") throw new BadRequestException("المبلغ لازم يبقى من عمود أرقام");
      const data = { dueKind: due?.kind ?? null, amountColumnId: due?.amountColumnId ?? null, repeat: due?.repeat ?? null, alertDays: due?.alertDays ?? null };
      const col = await tx.sheetColumn.update({ where: { id }, data, select: COLUMN });
      await this.audit.record({ module: ACCOUNTS, entity: "SheetColumn", entityId: id, action: "update", userId: me.id, before: { due: dueOf(before) }, after: { due: dueOf(col) } }, tx);
      return columnView(col);
    });
  }

  /**
   * finance 2/12 «الربحية»: each building's gross and net profit over a month / quarter / year (default: this month),
   * and all of them together this month, quarter and year (Cairo). Everything from the sheet's own cells.
   */
  async profit(period?: string, now = new Date()): Promise<SeatProfitView> {
    const { columns, rows } = await this.grid();
    const today = localDate(now);
    const calc = (p: string) => seatsProfit(columns, rows, periodMonths(p));
    const picked = period ?? today.slice(0, 7);
    const lines = calc(picked);
    return {
      period: picked,
      rows: lines.map((l, i) => ({ rowId: l.rowId, label: seatRowLabel(columns, rows[i]!.cells, i), missing: l.missing, payback: l.payback, gross: toDecimal(l.gross), net: toDecimal(l.net) })),
      total: sums(lines),
      now: { month: sums(calc(today.slice(0, 7))), quarter: sums(calc(quarterOfDay(today))), year: sums(calc(today.slice(0, 4))) },
    };
  }

  /** «دوره في الربحية»: which input a column holds (or none); the column's type must fit, one column per role. Audited. */
  setColumnRole(me: CurrentUser, id: string, role: SeatProfitRole | null): Promise<SheetColumnView> {
    return this.repo.db.$transaction(async (tx) => {
      const before = await this.repo.column(tx, id);
      if (!before) throw new NotFoundException(NO_COLUMN);
      if (before.fixed) throw new ConflictException(FIXED);
      if (role && SEAT_PROFIT_ROLE_TYPE[role] !== before.type) throw new BadRequestException(SEAT_PROFIT_ROLE_TYPE[role] === "date" ? "الدور ده لعمود تاريخ" : "الدور ده لعمود أرقام");
      const taken = role && (await tx.sheetColumn.findFirst({ where: { profitRole: role, id: { not: id } }, select: { name: true } }));
      if (taken) throw new ConflictException(`«${SEAT_PROFIT_ROLE_LABELS[role]}» على عمود «${taken.name}» · شيله من هناك الأول`);
      const col = await tx.sheetColumn.update({ where: { id }, data: { profitRole: role }, select: COLUMN });
      await this.audit.record({ module: ACCOUNTS, entity: "SheetColumn", entityId: id, action: "update", userId: me.id, before: { profitRole: before.profitRole }, after: { profitRole: role } }, tx);
      return columnView(col);
    });
  }

  /** «تصدير Excel»: the grid as it stands, audited like every export. */
  async exportGrid(me: CurrentUser) {
    const grid = await this.grid();
    await this.audit.record({ module: ACCOUNTS, entity: "SheetRow", entityId: "export", action: "export", userId: me.id, after: { rows: grid.rows.length } });
    return grid;
  }

  addColumn(me: CurrentUser, input: SheetColumnInput): Promise<SheetColumnView> {
    return this.repo.db.$transaction(async (tx) => {
      const col = await tx.sheetColumn.create({ data: { ...input, position: await this.repo.nextColumn(tx), createdById: me.id }, select: COLUMN });
      await this.audit.record({ module: ACCOUNTS, entity: "SheetColumn", entityId: col.id, action: "create", userId: me.id, after: input }, tx);
      return columnView(col);
    });
  }

  renameColumn(me: CurrentUser, id: string, name: string): Promise<SheetColumnView> {
    return this.repo.db.$transaction(async (tx) => {
      const before = await this.repo.column(tx, id);
      if (!before) throw new NotFoundException(NO_COLUMN);
      if (before.fixed) throw new ConflictException(FIXED);
      const col = await tx.sheetColumn.update({ where: { id }, data: { name }, select: COLUMN });
      await this.audit.record({ module: ACCOUNTS, entity: "SheetColumn", entityId: id, action: "update", userId: me.id, before: { name: before.name }, after: { name } }, tx);
      return columnView(col);
    });
  }

  /** One step right or left: the columns are renumbered in their new order. */
  async moveColumn(me: CurrentUser, id: string, by: -1 | 1): Promise<SheetGrid> {
    await this.repo.db.$transaction(async (tx) => {
      const cols = await this.repo.columns(tx);
      const i = cols.findIndex((c) => c.id === id);
      if (i < 0) throw new NotFoundException(NO_COLUMN);
      const j = i + by;
      if (cols[i]!.fixed || cols[j]?.fixed) throw new ConflictException("العمودين الثابتين أول الشيت دايمًا");
      if (j < 0 || j >= cols.length) return;
      [cols[i], cols[j]] = [cols[j]!, cols[i]!];
      for (const [position, c] of cols.entries()) await tx.sheetColumn.update({ where: { id: c.id }, data: { position } });
      await this.audit.record({ module: ACCOUNTS, entity: "SheetColumn", entityId: id, action: "update", userId: me.id, before: { position: i }, after: { position: j } }, tx);
    });
    return this.grid();
  }

  /** Off the grid; its values stay in the rows' JSON (unseen) and the audit line keeps the column. */
  async removeColumn(me: CurrentUser, id: string) {
    await this.repo.db.$transaction(async (tx) => {
      const before = await this.repo.column(tx, id);
      if (!before) throw new NotFoundException(NO_COLUMN);
      if (before.fixed) throw new ConflictException(FIXED);
      await tx.sheetColumn.delete({ where: { id } });
      await this.audit.record({ module: ACCOUNTS, entity: "SheetColumn", entityId: id, action: "delete", userId: me.id, before }, tx);
    });
  }

  addRow(me: CurrentUser): Promise<SheetRowView> {
    return this.repo.db.$transaction(async (tx) => {
      const row = await tx.sheetRow.create({ data: { position: await this.repo.nextRow(tx), createdById: me.id }, select: ROW });
      await this.audit.record({ module: ACCOUNTS, entity: "SheetRow", entityId: row.id, action: "create", userId: me.id, after: { cells: {} } }, tx);
      return rowView(row);
    });
  }

  /** One cell typed in, checked against its column's type; an empty value clears it. */
  setCell(me: CurrentUser, id: string, input: SheetCellInput): Promise<SheetRowView> {
    return this.repo.db.$transaction(async (tx) => {
      await this.repo.lockRow(tx, id); // read-modify-write of the row's cells: a second quick edit waits for this one
      const [row, col] = await Promise.all([this.repo.row(tx, id), this.repo.column(tx, input.columnId)]);
      if (!row) throw new NotFoundException(NO_ROW);
      if (!col) throw new NotFoundException(NO_COLUMN);
      const before = rowView(row).cells;
      const cells = Object.fromEntries(Object.entries(before).filter(([k]) => k !== col.id));
      if (input.value.trim()) {
        const v = SHEET_CELL[col.type as SheetCellType].safeParse(input.value.trim());
        if (!v.success) throw new BadRequestException(v.error.issues[0]!.message);
        cells[col.id] = v.data;
      }
      const saved = await tx.sheetRow.update({ where: { id }, data: { cells }, select: ROW });
      await this.audit.record({ module: ACCOUNTS, entity: "SheetRow", entityId: id, action: "update", userId: me.id, before: { cells: before }, after: { cells } }, tx);
      return rowView(saved);
    });
  }

  async removeRow(me: CurrentUser, id: string) {
    await this.repo.db.$transaction(async (tx) => {
      const before = await this.repo.row(tx, id);
      if (!before) throw new NotFoundException(NO_ROW);
      await tx.sheetRow.delete({ where: { id } });
      await this.audit.record({ module: ACCOUNTS, entity: "SheetRow", entityId: id, action: "delete", userId: me.id, before: { cells: rowView(before).cells } }, tx);
    });
  }

  // ── «الفولدرز» ──

  async folders(): Promise<SheetFolderView[]> {
    const [rows, counts] = await Promise.all([this.repo.folders(), this.repo.fileCounts()]);
    return rows.map((f) => ({ ...f, files: counts.get(f.id) ?? 0 }));
  }

  addFolder(me: CurrentUser, input: FolderInput): Promise<SheetFolderView> {
    return this.repo.db.$transaction(async (tx) => {
      const row = await tx.sheetFolder.create({ data: { name: input.name, createdById: me.id }, select: { id: true, name: true } });
      await this.audit.record({ module: "sheets_folders", entity: FOLDER, entityId: row.id, action: "create", userId: me.id, after: input }, tx);
      return { ...row, files: 0 };
    });
  }

  renameFolder(me: CurrentUser, id: string, input: FolderInput) {
    return this.repo.db.$transaction(async (tx) => {
      const before = await this.repo.folder(tx, id);
      if (!before) throw new NotFoundException(NO_FOLDER);
      const row = await tx.sheetFolder.update({ where: { id }, data: { name: input.name }, select: { id: true, name: true } });
      await this.audit.record({ module: "sheets_folders", entity: FOLDER, entityId: id, action: "update", userId: me.id, before, after: input }, tx);
      return row;
    });
  }

  /** Only an empty folder goes: its files are deleted one by one first, so nothing is lost by a slip. */
  async removeFolder(me: CurrentUser, id: string) {
    await this.repo.db.$transaction(async (tx) => {
      const before = await this.repo.folder(tx, id);
      if (!before) throw new NotFoundException(NO_FOLDER);
      if (await this.repo.countFiles(tx, id)) throw new ConflictException("الفولدر فيه ملفات · امسحها الأول");
      await tx.sheetFolder.delete({ where: { id } });
      await this.audit.record({ module: "sheets_folders", entity: FOLDER, entityId: id, action: "delete", userId: me.id, before }, tx);
    });
  }

  async folderFiles(id: string): Promise<SheetFileView[]> {
    if (!(await this.repo.folder(this.repo.db, id))) throw new NotFoundException(NO_FOLDER);
    return this.fileViews(await this.files.of(FOLDER, id));
  }

  /** The caller's finished uploads (PDF, Word, images only: FilesService.attach) go into the folder. */
  async addFiles(me: CurrentUser, id: string, fileIds: string[]) {
    await this.repo.db.$transaction(async (tx) => {
      const folder = await this.repo.folder(tx, id);
      if (!folder) throw new NotFoundException(NO_FOLDER);
      await this.files.attach(me, fileIds, FOLDER, id, tx);
      await this.audit.record({ module: "sheets_folders", entity: FOLDER, entityId: id, action: "update", userId: me.id, after: { folder: folder.name, added: fileIds } }, tx);
    });
    return this.folderFiles(id);
  }

  /** `open`: client 14/12 — shown in the browser (a PDF or a picture opens in a tab), not downloaded. */
  async fileLink(id: string, fileId: string, open = false) {
    if (!(await this.files.of(FOLDER, id)).some((f) => f.id === fileId)) throw new NotFoundException(NO_FILE);
    return this.files.downloadUrl(fileId, open);
  }

  async removeFile(me: CurrentUser, id: string, fileId: string) {
    const drop = await this.repo.db.$transaction(async (tx) => {
      const gone = await this.files.remove(fileId, FOLDER, id, tx);
      await this.audit.record({ module: "sheets_folders", entity: FOLDER, entityId: id, action: "update", userId: me.id, after: { removed: fileId } }, tx);
      return gone;
    });
    await drop();
  }

  // ── «الكومباني بروفايل» and «Availability»: one file each, same rules (client 29/11) ──

  async profile(which: SheetFileKey): Promise<SheetProfileView> {
    const versions = await this.files.of(PROFILE.entity, which);
    const [current] = await this.fileViews(versions.slice(-1));
    return { label: SHEET_FILES[which], current: current ?? null, previous: Math.max(0, versions.length - 1) };
  }

  /** A new version replaces the shown one; the older ones stay as File rows on the record (and in the audit trail). */
  async uploadProfile(me: CurrentUser, which: SheetFileKey, fileId: string): Promise<SheetProfileView> {
    await this.repo.db.$transaction(async (tx) => {
      await this.files.attach(me, [fileId], PROFILE.entity, which, tx);
      await this.audit.record({ module: "sheets_profile", entity: PROFILE.entity, entityId: which, action: "update", userId: me.id, after: { fileId } }, tx);
    });
    return this.profile(which);
  }

  async profileLink(which: SheetFileKey) {
    const versions = await this.files.of(PROFILE.entity, which);
    const current = versions.at(-1);
    if (!current) throw new NotFoundException(NO_FILE);
    return this.files.downloadUrl(current.id, false);
  }

  private async fileViews(rows: Awaited<ReturnType<FilesService["of"]>>): Promise<SheetFileView[]> {
    const names = await this.repo.names([...new Set(rows.map((r) => r.uploadedById))]);
    return rows.map((r) => ({ id: r.id, name: r.name, mime: r.mime, size: r.size, by: names.get(r.uploadedById) ?? "", at: r.createdAt.toISOString() }));
  }
}
