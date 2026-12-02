import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { PrismaClient } from "@places/db";
import type { ChecklistInput, ChecklistItemInput, ChecklistMarkInput, ChecklistPastPeriod, ChecklistView } from "@places/contracts";
import { type ChecklistRepeat, checklistProgress, itemDone, localDate, periodKey } from "@places/domain";
import { PRISMA } from "../../core/database/database.module";

/** how many past periods «اللي فات» shows */
const HISTORY = 12;

/**
 * Client 2/12 · «Checklist» (not a to-do list): each person's own lists, private to them — no manager sees them, so
 * every query carries `userId: me` and someone else's id is a 404. A repeating list starts clean every period: the
 * state is kept per period (ChecklistEntry.periodKey), so the old periods stay as its history. Not audited: it's a
 * personal note like the bell preferences, nothing of the company's changes.
 */
@Injectable()
export class ChecklistsService {
  constructor(@Inject(PRISMA) private readonly db: PrismaClient) {}

  async mine(userId: string): Promise<ChecklistView[]> {
    const today = localDate(new Date());
    const lists = await this.db.checklist.findMany({
      where: { userId, archivedAt: null }, orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      include: { items: { orderBy: [{ position: "asc" }, { createdAt: "asc" }], include: { entries: { orderBy: { periodKey: "desc" }, take: HISTORY + 1 } } } },
    });
    return lists.map((l) => {
      const repeat = l.repeat as ChecklistRepeat;
      const period = periodKey(repeat, today);
      const state = (i: (typeof l.items)[number], p: string) => {
        const e = i.entries.find((x) => x.periodKey === p);
        return { kind: i.kind as "tick" | "count", target: i.target, done: e?.done ?? false, count: e?.count ?? 0 };
      };
      const items = l.items.map((i) => ({ id: i.id, text: i.text, time: i.time, ...state(i, period) }));
      const past = [...new Set(l.items.flatMap((i) => i.entries.map((e) => e.periodKey)))].filter((p) => p < period).sort().reverse().slice(0, HISTORY);
      const history: ChecklistPastPeriod[] = past.map((p) => {
        const states = l.items.map((i) => ({ text: i.text, ...state(i, p) }));
        return {
          period: p, done: states.filter(itemDone).length, total: states.length,
          counts: states.filter((s) => s.kind === "count").map((s) => ({ text: s.text, count: s.count, target: s.target ?? 0 })),
        };
      });
      return { id: l.id, name: l.name, repeat, period, items, progress: checklistProgress(items), history };
    });
  }

  async create(userId: string, b: ChecklistInput) {
    const position = await this.db.checklist.count({ where: { userId, archivedAt: null } });
    const l = await this.db.checklist.create({ data: { userId, name: b.name, repeat: b.repeat, position } });
    return { id: l.id };
  }

  async update(userId: string, id: string, b: ChecklistInput) {
    await this.list(userId, id);
    await this.db.checklist.update({ where: { id }, data: { name: b.name, repeat: b.repeat } });
  }

  async archive(userId: string, id: string) {
    await this.list(userId, id);
    await this.db.checklist.update({ where: { id }, data: { archivedAt: new Date() } });
  }

  async order(userId: string, ids: string[]) {
    await this.db.$transaction(ids.map((id, position) => this.db.checklist.updateMany({ where: { id, userId }, data: { position } })));
  }

  async addItem(userId: string, id: string, b: ChecklistItemInput) {
    await this.list(userId, id);
    const position = await this.db.checklistItem.count({ where: { checklistId: id } });
    const i = await this.db.checklistItem.create({ data: { checklistId: id, ...this.itemData(b), position } });
    return { id: i.id };
  }

  async updateItem(userId: string, id: string, itemId: string, b: ChecklistItemInput) {
    await this.item(userId, id, itemId);
    await this.db.checklistItem.update({ where: { id: itemId }, data: this.itemData(b) });
  }

  async removeItem(userId: string, id: string, itemId: string) {
    await this.item(userId, id, itemId);
    await this.db.checklistItem.delete({ where: { id: itemId } });
  }

  async orderItems(userId: string, id: string, ids: string[]) {
    await this.list(userId, id);
    await this.db.$transaction(ids.map((itemId, position) => this.db.checklistItem.updateMany({ where: { id: itemId, checklistId: id }, data: { position } })));
  }

  /** The tick / count of the period the list is in now. */
  async mark(userId: string, id: string, itemId: string, b: ChecklistMarkInput) {
    const { checklist } = await this.item(userId, id, itemId);
    const key = periodKey(checklist.repeat as ChecklistRepeat, localDate(new Date()));
    const data = { ...(b.done !== undefined && { done: b.done }), ...(b.count !== undefined && { count: b.count }) };
    await this.db.checklistEntry.upsert({ where: { itemId_periodKey: { itemId, periodKey: key } }, create: { itemId, periodKey: key, ...data }, update: data });
  }

  private itemData(b: ChecklistItemInput) {
    return { text: b.text, kind: b.kind, target: b.kind === "count" ? (b.target ?? null) : null, time: b.time ?? null };
  }

  /** My list, or 404: someone else's id looks the same as one that doesn't exist. */
  private async list(userId: string, id: string) {
    const l = await this.db.checklist.findFirst({ where: { id, userId, archivedAt: null } });
    if (!l) throw new NotFoundException();
    return l;
  }

  private async item(userId: string, id: string, itemId: string) {
    const i = await this.db.checklistItem.findFirst({ where: { id: itemId, checklistId: id, checklist: { userId, archivedAt: null } }, include: { checklist: true } });
    if (!i) throw new NotFoundException();
    return i;
  }
}
