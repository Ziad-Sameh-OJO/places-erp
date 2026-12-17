import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Prisma, PrismaClient } from "@places/db";
import type { AskDeletion, ClientDeal, ClientFile, ClientFilters, ClientList, ClientRow, ClientSummary, LogInteraction, SetConsent, TimelineItem } from "@places/contracts";
import { KIND_MODULE, allowedValue, fromDecimal, isStale, keepsInventory, normalizePhone, seenKinds, seesAllOwners, partyBalance, seesOwnerNumbers, showsNumbers, staleBefore, toDecimal, withRole, type ClientKind, type ClientRole, type DealStatus } from "@places/domain";
import { PRISMA } from "../../core/database/database.module";
import { AuditService } from "../../core/audit/audit.service";
import { NotificationsService } from "../../core/notifications/notifications.service";
import { ownedBy } from "../../core/authz/scope";
import { EXPORT_LIMIT } from "../../core/http/excel";
import type { CurrentUser } from "../../core/auth/current-user.decorator";
import { SettingsService } from "../settings/settings.service";
import { closeUnitFollowups } from "../inventory/unit-followups";
import { type ClientSearch, ClientsRepository, type ClientRowRecord, type FileDealRecord } from "./clients.repository";

const NO_CLIENT = "الملف ده مش موجود أو مش معاك";
/** M-09: a field the person may only read (or not see) can't be written through its own endpoint. */
const LOCKED = "الحقل ده مقفول عليك";
/** The «أنواع التواصل» value that counts as the owner's update (default list, M-13; locked in the demo's wording). */
const OWNER_UPDATE = "ابديت مع المالك";

/**
 * M-10 · one file per client and owner. The list and the file read through the reader's scope (sales: the clients of
 * their own leads, M-10 4.1); the leads and inventory modules call joinAsClient / joinAsOwner inside their own
 * transaction so the file is made (or found by number) together with the change that makes it.
 */
@Injectable()
export class ClientsService {
  constructor(
    @Inject(PRISMA) private readonly db: PrismaClient,
    private readonly repo: ClientsRepository,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
  ) {}

  /** `part`: the page's own list (client 16/12) narrows the files to the sides whose list is open; the search doesn't pass one. */
  async list(me: CurrentUser, f: ClientFilters, part?: string): Promise<ClientList> {
    const [rows, total] = await this.repo.list(visibleTo(me, "view", part), shownFilters(f, me), staleBefore(new Date()), searchable(me));
    const deals = await this.repo.dealsOf(rows.map((r) => r.id), dealScope(me));
    const elsewhere = await elsewhereOf(this.db, me, f.q);
    return { items: rows.map((r) => toRow(r, deals.filter((d) => belongs(d, r.id)).length, me)), total, page: f.page, pageSize: f.pageSize, elsewhere };
  }

  /**
   * M-12 «أي جدول في السيستم يتصدّر Excel» (0.11): the list as filtered on the screen, every page, read through the same
   * scope and the same owner-number rule as the screen (M-10 4.1), so the file never holds a number the reader can't see.
   */
  async exportRows(me: CurrentUser, f: ClientFilters): Promise<ClientRow[]> {
    const [rows] = await this.repo.list(visibleTo(me, "export", "btnExport"), { ...shownFilters(f, me), page: 1, pageSize: EXPORT_LIMIT }, staleBefore(new Date()), searchable(me));
    const deals = await this.repo.dealsOf(rows.map((r) => r.id), dealScope(me));
    await this.audit.record({ module: "clients", entity: "Client", entityId: "export", action: "export", userId: me.id, after: { filters: f, rows: rows.length } });
    return rows.map((r) => toRow(r, deals.filter((d) => belongs(d, r.id)).length, me));
  }

  async summary(me: CurrentUser): Promise<ClientSummary> {
    const [clients, owners, ownersStale, both] = await this.repo.summary(visibleTo(me), staleBefore(new Date()));
    // the tile counts owners by their units' last update: nothing to show when that is hidden from the reader (M-09)
    // client 16/12 (Nancy): the number tiles are a part of each side of the page — a closed side's counts come as 0
    const tiles = (m: "clients" | "owners") => me.parts.open(m, "secTiles");
    return { clients: tiles("clients") ? clients : 0, owners: tiles("owners") ? owners : 0, ownersStale: staleShown(me) ? ownersStale : 0, both: tiles("clients") || tiles("owners") ? both : 0 };
  }

  async file(me: CurrentUser, id: string): Promise<ClientFile> {
    const c = await this.repo.file(visibleTo(me), id);
    if (!c) throw new NotFoundException(NO_CLIENT);
    const now = new Date();
    const deals = (await this.repo.dealsOf([id], dealScope(me))).map((d) => toDeal(d, id));
    const contracts = await this.repo.contracts(deals.map((d) => d.id));
    const names = new Map((await this.repo.userNames([...new Set([...c.interactions.map((i) => i.byId), ...(c.deletionAskedBy ? [c.deletionAskedBy] : [])])])).map((e) => [e.userId, e.name]));
    const balance = partyBalance(deals.map((d) => ({ status: d.status as DealStatus, due: fromDecimal(d.due), paid: fromDecimal(d.paid) })));
    const units = c.units.map((u) => ({ ...u, lastOwnerUpdateAt: u.lastOwnerUpdateAt.toISOString(), stale: isStale(u.lastOwnerUpdateAt, now) }));
    const codeOf = new Map(deals.map((d) => [d.id, d.code]));
    const h = me.fields.hidden("clients");
    // client 16/12 (Nancy): the drawer's units card and history are parts of the file's side of the page
    const history = sideOpen(me, c.kind, "drawerHistory");
    // the history is the contacts logged and the deals: each part goes with its own field (M-09)
    const timeline: TimelineItem[] = !history ? [] : [
      ...(h.has("timeline") ? [] : c.interactions.map((i) => ({ at: i.at.toISOString(), text: `${i.kind}: ${i.text}`, by: names.get(i.byId) ?? null }))),
      ...(h.has("deals") ? [] : deals.map((d) => ({ at: d.closedAt, text: `صفقة ${d.code} على ${d.unit}`, by: null }))),
    ].sort((a, b) => b.at.localeCompare(a.at));
    return hideFile({
      ...toRow(c, deals.length, me), preferredContact: c.preferredContact, units: sideOpen(me, c.kind, "drawerUnits") ? units : [], deals, marketingConsent: c.marketingConsent,
      deletionAsked: c.deletionAskedAt ? { at: c.deletionAskedAt.toISOString(), by: c.deletionAskedBy ? names.get(c.deletionAskedBy) ?? null : null, reason: c.deletionReason ?? "" } : null,
      contracts: contracts.map((k) => ({ id: k.id, code: k.code, deal: codeOf.get(k.dealId) ?? "", startsOn: day(k.startsOn), endsOn: day(k.endsOn), status: k.status })),
      leads: c.leads.map((l) => ({ id: l.id, code: l.code, stage: l.stage, createdAt: l.createdAt.toISOString() })),
      balance: { paid: toDecimal(balance.paid), remaining: toDecimal(balance.remaining) },
      timeline, interactionKinds: (await this.settings.all()).interactionTypes.filter((k) => k.active).map((k) => k.value),
    }, me);
  }

  /** M-10 2.1 step 5: a call, a visit, a complaint… on a file the reader sees; it counts as dealing with them (3.3). */
  async logInteraction(me: CurrentUser, id: string, input: LogInteraction) {
    if (me.fields.fixed("clients").has("timeline")) throw new ForbiddenException(LOCKED);
    const kinds = (await this.settings.all()).interactionTypes;
    if (!allowedValue(kinds, input.kind)) throw new BadRequestException("اختار نوع التواصل من القايمة");
    return this.db.$transaction(async (tx) => {
      const c = await tx.client.findFirst({ where: { AND: [visibleTo(me, "create", "btnLog"), { id, archivedAt: null }] }, select: { id: true, status: true } });
      if (!c) throw new NotFoundException(NO_CLIENT);
      const row = await this.repo.addInteraction(tx, { clientId: id, kind: input.kind, text: input.text, byId: me.id });
      await tx.client.update({ where: { id }, data: { lastContactAt: row.at, status: "active" } });
      await this.audit.record({ module: "clients", entity: "ClientInteraction", entityId: row.id, action: "create", userId: me.id, after: row }, tx);
      // demo clients.js: «ابديت مع المالك» is the owner's monthly update (M-10 2.4 = M-03 «last update») for all their units
      // …unless the reader may not change the units' last update (M-09 inventory rules): then the contact is only logged
      // and the update itself is the inventory's job (M-10 1.2 · 2.4: Manar / Randa), like the unit's own button (2.29)
      if (input.kind === OWNER_UPDATE && keepsInventory(me.grants) && !me.fields.fixed("inventory").has("lastOwnerUpdateAt")) {
        const units = await this.repo.touchOwnerUnits(tx, id, row.at);
        for (const u of units) {
          await this.audit.record({ module: "inventory", entity: "Unit", entityId: u.id, action: "update", userId: me.id, before: { lastOwnerUpdateAt: u.lastOwnerUpdateAt }, after: { lastOwnerUpdateAt: row.at } }, tx);
        }
        // as the unit's own button does (2.29): their follow-ups are done, or the stale-units job never opens the next one
        await closeUnitFollowups(tx, this.audit, me.id, units.map((u) => u.id), row.at);
      }
      return { id: row.id, at: row.at.toISOString() };
    });
  }

  /**
   * 2.29 · «ابديت مع المالك النهارده» on one unit (M-03 2.4): the contact goes on the owner's file like one logged
   * there (M-10 2.4), in the unit's transaction. The unit's own last update is the inventory's to change.
   */
  async logOwnerUpdate(tx: Prisma.TransactionClient, by: string, clientId: string, text: string) {
    const row = await this.repo.addInteraction(tx, { clientId, kind: OWNER_UPDATE, text, byId: by });
    await tx.client.update({ where: { id: clientId }, data: { lastContactAt: row.at, status: "active" } });
    await this.audit.record({ module: "clients", entity: "ClientInteraction", entityId: row.id, action: "create", userId: by, after: row }, tx);
  }

  /** M-10 3.1 «موافقة على التواصل التسويقي»: written by sales (and whoever edits files), audited old → new. */
  async setConsent(me: CurrentUser, id: string, input: SetConsent) {
    if (me.fields.fixed("clients").has("marketingConsent")) throw new ForbiddenException(LOCKED);
    await this.db.$transaction(async (tx) => {
      const c = await tx.client.findFirst({ where: { AND: [visibleTo(me, "create", "btnConsent"), { id }] }, select: { marketingConsent: true } });
      if (!c) throw new NotFoundException(NO_CLIENT);
      if (c.marketingConsent === input.consent) return;
      await tx.client.update({ where: { id }, data: { marketingConsent: input.consent } });
      await this.audit.record({ module: "clients", entity: "Client", entityId: id, action: "update", userId: me.id, before: { marketingConsent: c.marketingConsent }, after: { marketingConsent: input.consent } }, tx);
    });
  }

  /**
   * M-10 2.3: «عميل عايز يمسح بياناته: الطلب بيروح للإدارة (حماية البيانات)». The request is recorded on the file and
   * management is told; what management then does with it isn't settled by the client yet, so nothing is erased here.
   */
  async askDeletion(me: CurrentUser, id: string, input: AskDeletion) {
    if (me.fields.fixed("clients").has("deletionAsked")) throw new ForbiddenException(LOCKED);
    const c = await this.db.$transaction(async (tx) => {
      const file = await tx.client.findFirst({ where: { AND: [visibleTo(me, "create", "btnConsent"), { id }] }, select: { name: true, deletionAskedAt: true } });
      if (!file) throw new NotFoundException(NO_CLIENT);
      if (file.deletionAskedAt) throw new BadRequestException("طلب مسح البيانات اتبعت للإدارة قبل كده");
      const at = new Date();
      await tx.client.update({ where: { id }, data: { deletionAskedAt: at, deletionAskedBy: me.id, deletionReason: input.reason } });
      await this.audit.record({ module: "clients", entity: "Client", entityId: id, action: "deletion-request", userId: me.id, after: { deletionAskedAt: at, reason: input.reason } }, tx);
      return file;
    });
    await this.notifications.notify({ event: "client.deletion", text: `${c.name} طالب يمسح بياناته (حماية البيانات) · ${input.reason} · من ${me.name}`, link: "/clients" });
  }

  /**
   * M-10 2.1 / 7.1: a lead reached Done Deal → its client file. A number that's already on a file joins that file
   * (an owner who rents becomes «both»); otherwise a new file. Runs in the caller's transaction.
   */
  /**
   * M-10 2.1 steps 3–4 (2.11): Manar or Randa enter a unit with its owner's number → the owner's file is made with that
   * first unit, or the number's file is found (a client who brings a unit becomes «both»). Returns the file to link
   * the unit to; null when what was typed isn't a phone number. Runs in the inventory's transaction.
   */
  joinAsOwner(tx: Prisma.TransactionClient, by: string, owner: { name: string | null; phone: string }): Promise<string | null> {
    if (!normalizePhone(owner.phone)) return Promise.resolve(null);
    return this.join(tx, by, "owner", { name: owner.name || owner.phone, company: null, phones: [owner.phone] });
  }

  async joinAsClient(tx: Prisma.TransactionClient, by: string, lead: { id: string; name: string; phones: string[]; company: string | null }) {
    const clientId = await this.join(tx, by, "client", { name: lead.name, company: lead.company, phones: lead.phones });
    await tx.lead.update({ where: { id: lead.id }, data: { clientId } });
    return clientId;
  }

  /** M-10 2.3: a new lead whose number is on a file belongs to it, so the salesperson sees the history. */
  async fileOf(tx: Prisma.TransactionClient, phones: string[]): Promise<string | null> {
    const found = await this.repo.byPhones(tx, normalized(phones));
    return found[0]?.client.id ?? null;
  }

  private async join(tx: Prisma.TransactionClient, by: string, role: ClientRole, p: { name: string; company: string | null; phones: string[] }) {
    const phones = normalized(p.phones);
    const known = await this.repo.byPhones(tx, phones);
    const now = new Date();
    const old = known[0]?.client;
    if (old) {
      // the person's numbers are on more than one file: suggested to Operations as a merge (M-10 2.2)
      for (const other of new Set(known.map((k) => k.client.id).filter((x) => x !== old.id))) {
        const m = await this.repo.suggestMerge(tx, old.id, other, `نفس الشخص: ${p.name} · أرقامه على ملفين`);
        if (m) await this.audit.record({ module: "clients", entity: "ClientMerge", entityId: m.id, action: "create", userId: by, after: m }, tx);
      }
      // only numbers nobody has yet are added: a number on another file is for Operations' merge (M-10 2.2)
      const fresh = phones.filter((ph) => !known.some((k) => k.phone === ph));
      const kind = withRole(old.kind, role);
      await tx.client.update({ where: { id: old.id }, data: { kind, status: "active", lastContactAt: now, phones: { create: fresh.map((phone) => ({ phone })) } } });
      if (kind !== old.kind || fresh.length) {
        await this.audit.record({ module: "clients", entity: "Client", entityId: old.id, action: "update", userId: by, before: { kind: old.kind }, after: { kind, phones: fresh } }, tx);
      }
      return old.id;
    }
    const c = await tx.client.create({
      data: { name: p.name, company: p.company, kind: role, createdById: by, lastContactAt: now, phones: { create: phones.map((phone) => ({ phone })) } },
    });
    await this.audit.record({ module: "clients", entity: "Client", entityId: c.id, action: "create", userId: by, after: { ...c, phones } }, tx);
    return c.id;
  }
}

/**
 * Who sees which file (M-10 4.1): sales the clients of their own leads (their team's for a Team Leader); Inventory,
 * Operations, management and finance every file. The data scope is the role's, inside the query.
 */
export function visibleTo(me: CurrentUser, action: "view" | "create" | "edit" | "export" = "view", part?: string): Prisma.ClientWhereInput {
  const own = ownedBy(me);
  const scoped: Prisma.ClientWhereInput = Object.keys(own).length ? { leads: { some: own } } : {};
  // client 14/12: «العملاء» and «الملاك» apart — a client file by the first, an owner file by the second, one that is
  // both by either; whoever keeps the inventory sees every owner, not only the owners of their own leads
  // client 16/12 (Nancy): `part` — a part of the page on each side (the list, the export, a drawer button): a side whose
  // part is closed drops out, the same way as a side without the permission
  const kinds = seenKinds(me.grants, action).filter((k) => !part || me.parts.open(KIND_MODULE[k], part));
  const or: Prisma.ClientWhereInput[] = [];
  if (kinds.includes("client")) or.push({ kind: { in: ["client", "both"] }, ...scoped });
  if (kinds.includes("owner")) or.push({ kind: { in: ["owner", "both"] }, ...(seesAllOwners(me.grants) ? {} : scoped) });
  return { archivedAt: null, OR: or.length ? or : [{ id: { in: [] } }] };
}

/**
 * Client 14/12: a number searched that belongs to a file of a kind the reader has no permission for at all — «الرقم ده
 * موجود في العملاء» without any of its data. Another salesperson's client (a narrower scope) isn't told.
 */
async function elsewhereOf(db: Pick<PrismaClient, "client">, me: CurrentUser, q: string | undefined): Promise<ClientRole | null> {
  const phone = q ? normalizePhone(q) : null;
  const missing = (["client", "owner"] as const).filter((r) => !me.grants.can(KIND_MODULE[r], "view"));
  if (!phone || !missing.length) return null;
  const kinds: Array<"client" | "owner" | "both"> = missing.length === 2 ? ["client", "owner", "both"] : [missing[0]!, "both"];
  const hit = await db.client.findFirst({ where: { archivedAt: null, kind: { in: kinds }, phones: { some: { phone } } }, select: { kind: true } });
  if (!hit) return null;
  return hit.kind === "both" ? missing[0]! : (hit.kind as ClientRole);
}

/**
 * The file's deals as the deals module shows them (M-02 4.1): a salesperson the deals they are on, a TL their team's,
 * the managers all of them — the file doesn't open a wider window on deals than the sheet does.
 */
function dealScope(me: CurrentUser): Prisma.DealWhereInput {
  const own = ownedBy(me, "employeeId");
  return Object.keys(own).length ? { participants: { some: own } } : {};
}

/** PENDING_REVIEW → «Pending Review»: the deal statuses the team uses (M-02). */
const dealStatus = (db: string) => db.toLowerCase().split("_").map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ") as DealStatus;
const normalized = (phones: string[]) => [...new Set(phones.map(normalizePhone).filter((p): p is string => p !== null))];
const day = (d: Date) => d.toISOString().slice(0, 10);
const belongs = (d: FileDealRecord, id: string) => d.lead?.clientId === id || d.unit.ownerId === id;

/**
 * Owners' numbers never leave the API for people who may not see them (M-10 4.1), not just hidden on the screen; and
 * M-09: a field hidden from the reader is blank (its kind kept) in the list, the file and the export.
 */
function toRow(r: ClientRowRecord, deals: number, me: CurrentUser): ClientRow {
  const h = me.fields.hidden("clients");
  return {
    id: r.id, name: r.name, company: h.has("company") ? null : r.company, kind: r.kind, status: r.status,
    phones: showsNumbers(r.kind, me.grants) && !h.has("phones") ? r.phones.map((p) => p.phone) : null,
    units: h.has("units") ? 0 : r._count.units, deals: h.has("deals") ? 0 : deals, lastContactAt: h.has("lastContactAt") ? "" : r.lastContactAt.toISOString(),
  };
}

/** M-09 · the rest of the file: what's hidden in «clients» is blank or gone; its units follow the reader's «inventory» rules too. */
function hideFile(f: ClientFile, me: CurrentUser): ClientFile {
  const h = me.fields.hidden("clients"), inv = me.fields.hidden("inventory"), dl = me.fields.hidden("deals");
  // the deals' money follows the reader's deals rules too: the commission due, and what was collected
  const noDue = dl.has("commissionOwner") || dl.has("commissionClient"), noPaid = dl.has("collected");
  if (!h.size && !inv.size && !noDue && !noPaid) return f;
  const money = h.has("balance") || noDue || noPaid;
  return {
    ...f,
    units: h.has("units") ? [] : f.units.map((u) => ({ ...u, space: inv.has("space") ? 0 : u.space, lastOwnerUpdateAt: inv.has("lastOwnerUpdateAt") ? "" : u.lastOwnerUpdateAt, stale: inv.has("stale") ? false : u.stale })),
    deals: h.has("deals") ? [] : f.deals.map((d) => ({ ...d, due: h.has("balance") || noDue ? "" : d.due, paid: h.has("balance") || noPaid ? "" : d.paid })),
    balance: money ? { paid: "", remaining: "" } : f.balance,
    contracts: h.has("contracts") ? [] : f.contracts,
    marketingConsent: h.has("marketingConsent") ? null : f.marketingConsent,
    deletionAsked: h.has("deletionAsked") ? null : f.deletionAsked,
  };
}

/** M-09: searching or filtering by a field hidden from the reader would tell its value, so that part is left out. */
function searchable(me: CurrentUser): ClientSearch {
  const h = me.fields.hidden("clients");
  return { numbers: h.has("phones") ? "none" : seesOwnerNumbers(me.grants) ? "all" : "clients", company: !h.has("company"), units: !h.has("units") };
}
/**
 * Client 16/12 (Nancy): «الملاك اللي محتاجين تحديث» is a part of the owners' side; whoever has no «الملاك» at all keeps
 * it as before (the owners of his «both» files), so nothing changes for him.
 */
const staleOpen = (me: CurrentUser) => !me.grants.can("owners", "view") || me.parts.open("owners", "secStale");
const staleShown = (me: CurrentUser) => !me.fields.hidden("clients").has("units") && !me.fields.hidden("inventory").has("lastOwnerUpdateAt") && staleOpen(me);
/** Client 16/12 (Nancy): a part on the file's side of the page — «العملاء» for a client, «الملاك» for an owner, either for «both». */
export const sideOpen = (me: CurrentUser, kind: ClientKind, key: string): boolean =>
  (kind !== "owner" && me.parts.open("clients", key)) || (kind !== "client" && me.parts.open("owners", key));
const shownFilters = (f: ClientFilters, me: CurrentUser): ClientFilters => (staleShown(me) ? f : { ...f, stale: undefined });

/** One deal as this file's person sees it: the client commission if they're the client, the owner's if it's their unit. */
function toDeal(d: FileDealRecord, id: string): ClientDeal {
  const side = d.lead?.clientId === id ? "client" : "owner";
  const due = side === "client" ? d.commissionClient : d.commissionOwner;
  const paid = d.payments.filter((p) => p.side === side).reduce((s, p) => s + fromDecimal(p.amount.toFixed(2)), 0);
  return {
    id: d.id, code: d.code, unit: d.unit.code, type: d.type, status: dealStatus(d.status), closedAt: d.closedAt.toISOString(),
    side, due: due.toFixed(2), paid: toDecimal(paid),
  };
}
