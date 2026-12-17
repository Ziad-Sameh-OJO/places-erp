import { Inject, Injectable } from "@nestjs/common";
import type { Prisma, PrismaClient } from "@places/db";
import { TYPED_SOURCES, YEAR_CLOSE } from "@places/domain";
import { PRISMA } from "../../core/database/database.module";

export type Tx = Prisma.TransactionClient;
type JournalWhere = { from?: string | undefined; to?: string | undefined; accountId?: string | undefined; q?: string | undefined; auto?: boolean | undefined; unreviewed?: boolean | undefined };
export interface AccountRow { id: string; code: string; name: string; parentId: string | null; nature: string; kind: string | null; fixed: boolean }
export interface LineInput { accountId: string; debit: string; credit: string }

const ACCOUNT = { id: true, code: true, name: true, parentId: true, nature: true, kind: true, fixed: true } as const;

/** Prisma only: the chart, the journal and the sums behind the live balances. No decisions here. */
@Injectable()
export class LedgerRepository {
  constructor(@Inject(PRISMA) private readonly db: PrismaClient) {}

  accounts(tx: Tx | PrismaClient = this.db): Promise<AccountRow[]> {
    return tx.account.findMany({ where: { archivedAt: null }, select: ACCOUNT, orderBy: { code: "asc" } });
  }

  account(id: string, tx: Tx | PrismaClient = this.db) {
    return tx.account.findFirst({ where: { id, archivedAt: null }, select: { ...ACCOUNT, _count: { select: { lines: true, children: true } } } });
  }

  accountByCode(code: string, tx: Tx | PrismaClient = this.db) {
    return tx.account.findUnique({ where: { code }, select: ACCOUNT });
  }

  childByName(parentId: string, name: string, tx: Tx) {
    return tx.account.findFirst({ where: { parentId, name }, select: ACCOUNT });
  }

  childCodes(parentId: string, tx: Tx | PrismaClient = this.db) {
    return tx.account.findMany({ where: { parentId }, select: { code: true } }).then((r) => r.map((x) => x.code));
  }

  /** Debit and credit per account from a day on (the income statement's month / year). */
  sumsSince(from: Date, tx: Tx | PrismaClient = this.db, until?: Date) {
    return tx.journalLine.groupBy({ by: ["accountId"], where: { entry: { date: { gte: from, ...(until && { lt: until }) } } }, _sum: { debit: true, credit: true } });
  }

  /** Total debit and credit per account (each account's own lines). */
  sums(tx: Tx | PrismaClient = this.db) {
    return tx.journalLine.groupBy({ by: ["accountId"], _sum: { debit: true, credit: true } });
  }

  /** «خزنة الدولار»: the dollar moves behind these entries, and the old ones that have no entry (before client 2/12). */
  usdMoves(entryIds: string[]) {
    return this.db.usdMove.findMany({ where: { OR: [{ entryId: { in: entryIds } }, { entryId: null }] }, select: { entryId: true, direction: true, amount: true } });
  }

  /** «خزنة الدولار» (client 2/12): the dollars in and out, for the «$ X» next to 11106. */
  usdTotals() {
    return this.db.usdMove.groupBy({ by: ["direction"], _sum: { amount: true } });
  }

  createAccount(data: { code: string; name: string; parentId: string; nature: string; kind: string | null; holderId?: string; partyType?: string; partyId?: string }, tx: Tx) {
    return tx.account.create({ data, select: ACCOUNT });
  }

  /** 9.12: a client's / salesperson's own account, if it was opened already. */
  partyAccount(partyType: string, partyId: string, tx: Tx | PrismaClient = this.db) {
    return tx.account.findUnique({ where: { partyType_partyId: { partyType, partyId } }, select: ACCOUNT });
  }

  /** A person's own sub-account under a parent (131 سلف · 134 عهد), if it was opened already. */
  holderAccount(parentId: string, holderId: string, tx: Tx | PrismaClient = this.db) {
    return tx.account.findFirst({ where: { parentId, holderId, archivedAt: null }, select: ACCOUNT });
  }

  caps(tx: Tx | PrismaClient = this.db) {
    return tx.account.findMany({ where: { cap: { not: null }, archivedAt: null }, select: { id: true, cap: true } });
  }

  setCap(id: string, cap: string, tx: Tx) {
    return tx.account.update({ where: { id }, data: { cap }, select: { id: true } });
  }

  setEntrySource(entryId: string, sourceId: string, tx: Tx) {
    return tx.journalEntry.update({ where: { id: entryId }, data: { sourceId } });
  }

  /** Until the transaction ends: one at a time for `key` (a payroll month, a bill, the opening balances). */
  lock(key: string, tx: Tx) {
    return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
  }

  /** Which of these accounts already have an opening balance (a bulk batch or their own opening, 9.5). */
  async opened(ids: string[], tx: Tx) {
    const rows = await tx.journalLine.findMany({ where: { accountId: { in: ids }, entry: { source: "opening" } }, distinct: ["accountId"], select: { accountId: true } });
    return new Set(rows.map((r) => r.accountId));
  }

  lockChildren(parentCode: string, tx: Tx) {
    return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`account-children:${parentCode}`}))`;
  }

  /** Until the transaction ends: one money-out at a time per account, in a fixed order so two of them can't deadlock. */
  async lockBalances(ids: string[], tx: Tx) {
    for (const id of [...new Set(ids)].sort()) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`account-balance:${id}`}))`;
  }

  accountSums(accountId: string, tx: Tx) {
    return tx.journalLine.aggregate({ where: { accountId }, _sum: { debit: true, credit: true } });
  }

  setParty(id: string, partyId: string, tx: Tx) {
    return tx.account.update({ where: { id }, data: { partyId } });
  }

  sourceSums(accountId: string, source: string, sourceId: string, tx: Tx) {
    return tx.journalLine.aggregate({ where: { accountId, entry: { source, sourceId } }, _sum: { debit: true, credit: true } });
  }

  sourceLines(accountId: string, source: string) {
    return this.db.journalLine.findMany({ where: { accountId, entry: { source } }, select: { debit: true, credit: true, entry: { select: { sourceId: true, date: true } } } });
  }

  closedMonths(tx: Tx | PrismaClient = this.db) {
    return tx.financePeriod.findMany({ select: { month: true, status: true } });
  }

  closeMonth(month: string, status: string, closedById: string, tx: Tx) {
    return tx.financePeriod.upsert({ where: { month }, create: { month, status, closedById }, update: { status, closedById, closedAt: new Date() } });
  }

  /** (43) the one person with the right edits a manual entry: new date, memo and lines, same number. */
  replaceEntry(id: string, data: { date: Date; memo: string }, lines: LineInput[], tx: Tx) {
    return tx.journalEntry.update({ where: { id }, data: { ...data, lines: { deleteMany: {}, create: lines } }, select: { id: true, no: true } });
  }

  /** An account that gets its first sub-account carries its movements down to «(عام)» (M-07, 4 Nov). */
  moveLines(fromId: string, toId: string, tx: Tx) {
    return tx.journalLine.updateMany({ where: { accountId: fromId }, data: { accountId: toId } });
  }

  archiveAccount(id: string, tx: Tx) {
    return tx.account.update({ where: { id }, data: { archivedAt: new Date() }, select: ACCOUNT });
  }

  createEntry(data: { date: Date; nature: string; source: string; sourceId: string | null; memo: string; createdById: string }, lines: LineInput[], tx: Tx) {
    return tx.journalEntry.create({ data: { ...data, lines: { create: lines } }, select: { id: true, no: true } });
  }

  /** 9.6: what a source posted (a deal's revenue and commissions), with the ids of the entries that already reverse one of them. */
  async posted(source: string, sourceId: string, tx: Tx) {
    const entries = await tx.journalEntry.findMany({ where: { source, sourceId }, orderBy: { no: "asc" }, include: { lines: true } });
    const reversed = await tx.journalEntry.findMany({ where: { source: "reversal", sourceId: { in: entries.map((e) => e.id) } }, select: { sourceId: true } });
    return { entries, reversed: new Set(reversed.map((r) => r.sourceId)) };
  }

  private entryWhere(f: JournalWhere): Prisma.JournalEntryWhereInput {
    return {
      // «القيود الأوتوماتيك» (client 2/12): every source but what a person typed (isAutoEntry), and «لسه ماتراجعش»
      ...(f.auto ? { source: { notIn: TYPED_SOURCES } } : {}),
      ...(f.unreviewed ? { reviewedAt: null } : {}),
      ...(f.from || f.to ? { date: { ...(f.from ? { gte: new Date(`${f.from}T00:00:00Z`) } : {}), ...(f.to ? { lte: new Date(`${f.to}T00:00:00Z`) } : {}) } } : {}),
      ...(f.accountId ? { lines: { some: { accountId: f.accountId } } } : {}),
      ...(f.q ? { OR: [{ memo: { contains: f.q, mode: "insensitive" } }, { nature: { contains: f.q } }] } : {}),
    };
  }

  entries(f: JournalWhere & { page: number; pageSize: number }) {
    const where = this.entryWhere(f);
    return this.db.$transaction([
      this.db.journalEntry.findMany({ where, orderBy: [{ date: "desc" }, { no: "desc" }], skip: (f.page - 1) * f.pageSize, take: f.pageSize, include: { lines: { orderBy: { debit: "desc" } } } }),
      this.db.journalEntry.count({ where }),
      this.db.journalLine.aggregate({ where: { entry: where }, _sum: { debit: true, credit: true } }),
    ]);
  }

  entry(id: string, tx: Tx | PrismaClient = this.db) {
    return tx.journalEntry.findUnique({ where: { id }, include: { lines: { orderBy: { debit: "desc" } } } });
  }

  /** Client 17/12: the lines on these (expense) accounts in the period, each with the voucher that made it (the person). */
  expenseLines(accountIds: string[], range: { from?: string | undefined; to?: string | undefined }) {
    const date = { ...(range.from ? { gte: new Date(`${range.from}T00:00:00Z`) } : {}), ...(range.to ? { lte: new Date(`${range.to}T00:00:00Z`) } : {}) };
    return this.db.journalLine.findMany({
      where: { accountId: { in: accountIds }, ...(range.from || range.to ? { entry: { date } } : {}) },
      include: { entry: true, account: { select: { code: true, name: true } } }, orderBy: [{ entry: { date: "asc" } }, { entry: { no: "asc" } }],
    });
  }

  movesOf(entryIds: string[]) {
    return entryIds.length ? this.db.treasuryMove.findMany({ where: { entryId: { in: entryIds } }, select: { entryId: true, party: true, partyId: true, account: { select: { holderId: true } } } }) : Promise.resolve([]);
  }

  activePeople() {
    return this.db.employee.findMany({ where: { user: { status: "ACTIVE" } }, select: { userId: true, name: true }, orderBy: { name: "asc" } });
  }

  accountLines(accountId: string, range: { from?: string | undefined; to?: string | undefined } = {}) {
    const date = { ...(range.from ? { gte: new Date(`${range.from}T00:00:00Z`) } : {}), ...(range.to ? { lte: new Date(`${range.to}T00:00:00Z`) } : {}) };
    return this.db.journalLine.findMany({ where: { accountId, ...(range.from || range.to ? { entry: { date } } : {}) }, include: { entry: true }, orderBy: [{ entry: { date: "asc" } }, { entry: { no: "asc" } }] });
  }

  /** The entries a request posted automatically, as committed (a rolled-back one is simply not there). */
  entriesByIds(ids: string[]) {
    return this.db.journalEntry.findMany({ where: { id: { in: ids } }, orderBy: { no: "asc" }, include: { lines: true } });
  }

  /** Who holds finance «approve», by role or by a personal override (told of every automatic entry, client 2/12). */
  financeApprovers() {
    const approve = { module: "finance", actions: { has: "approve" } };
    return this.db.user.findMany({ where: { status: "ACTIVE", OR: [
      { overrides: { some: approve } },
      // an override replaces the roles for its module
      { roles: { some: { role: { permissions: { some: approve } } } }, overrides: { none: { module: "finance" } } },
    ] }, select: { id: true } });
  }

  setReviewed(id: string, by: string | null, tx: Tx) {
    return tx.journalEntry.update({ where: { id }, data: { reviewedById: by, reviewedAt: by ? new Date() : null } });
  }

  names(userIds: string[]) {
    return this.db.employee.findMany({ where: { userId: { in: userIds } }, select: { userId: true, name: true } });
  }

  /** «إقفال السنة» (client 29/11): every year's closing entry, with its lines. */
  yearCloses(tx: Tx | PrismaClient = this.db) {
    return tx.journalEntry.findMany({ where: { source: YEAR_CLOSE }, include: { lines: true } });
  }

  deleteEntry(id: string, tx: Tx) {
    return tx.journalEntry.delete({ where: { id }, select: { id: true } });
  }

  firstEntry() {
    return this.db.journalEntry.findFirst({ orderBy: { date: "asc" }, select: { date: true } });
  }
}
