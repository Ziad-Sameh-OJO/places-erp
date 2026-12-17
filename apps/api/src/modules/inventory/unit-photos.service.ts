import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Prisma, PrismaClient } from "@places/db";
import { FILE_KINDS, type UnitPhotoView } from "@places/contracts";
import { MAX_UNIT_PHOTOS, fillsUnitFolder, keepsInventory, photoOrder } from "@places/domain";
import { PRISMA } from "../../core/database/database.module";
import { AuditService } from "../../core/audit/audit.service";
import { FilesService } from "../../core/files/files.service";
import type { CurrentUser } from "../../core/auth/current-user.decorator";
import { InventoryRepository } from "./inventory.repository";

const NO_UNIT = "الوحدة مش موجودة";

/**
 * 2.4 · a unit's photos (M-03 1.2: on the unit's page in the system instead of the Drive). The files go up through
 * core/files; here they're tied to the unit, ordered (the first is the main photo), and removed — by the people who
 * edit the inventory only. Whoever may see the unit sees its photos.
 */
@Injectable()
export class UnitPhotosService {
  constructor(
    @Inject(PRISMA) private readonly db: PrismaClient,
    private readonly repo: InventoryRepository,
    private readonly audit: AuditService,
    private readonly files: FilesService,
  ) {}

  /** Short links for these files (5 minutes), by file id; `inline` false = saved, not opened. A file storage hiccup leaves a photo out, never the list. */
  async links(fileIds: string[], inline = true): Promise<Map<string, string>> {
    const pairs = await Promise.all(fileIds.map(async (id) => [id, await this.files.downloadUrl(id, inline).then((l) => l.url, () => null)] as const));
    return new Map(pairs.filter((p): p is readonly [string, string] => p[1] !== null));
  }

  async list(me: CurrentUser, unitId: string): Promise<UnitPhotoView[]> {
    await this.visibleUnit(me, unitId);
    return this.view(unitId);
  }

  /** The folder, for a caller that already checked who may open it: a Retouch task's designer (4.12, M-03 3.1). */
  async view(unitId: string): Promise<UnitPhotoView[]> {
    const photos = await this.repo.photos(unitId);
    const ids = photos.map((p) => p.fileId);
    const [files, links, saves] = await Promise.all([this.files.names(ids), this.links(ids), this.links(ids, false)]);
    const cover = photos.find((p) => !p.pdf)?.fileId;
    const people = new Map((await this.repo.namesByUser([...new Set(files.map((f) => f.uploadedById))])).map((e) => [e.userId, e.name]));
    return photos.flatMap((p) => {
      const url = links.get(p.fileId), download = saves.get(p.fileId), f = files.find((n) => n.id === p.fileId);
      return url && download && f ? [{ id: p.fileId, name: f.name, url, download, pdf: p.pdf, main: p.fileId === cover, by: people.get(f.uploadedById) ?? null, at: f.createdAt.toISOString() }] : [];
    });
  }

  /**
   * 2.22 · the whole folder as `<code> - Pic & Info.zip`, for whoever sees the unit. The download is audited before it
   * starts; the files are read one at a time while the ZIP streams (a file storage can't read is left out).
   */
  async zip(me: CurrentUser, unitId: string): Promise<{ filename: string; entries: AsyncIterable<{ name: string; data: Buffer }> }> {
    return this.zipOf(me, await this.visibleUnit(me, unitId));
  }

  /** The ZIP of a unit the caller was already let into (the unit page, or a Retouch task, 4.12). */
  async zipOf(me: CurrentUser, u: { id: string; code: string }): Promise<{ filename: string; entries: AsyncIterable<{ name: string; data: Buffer }> }> {
    const unitId = u.id;
    const ids = (await this.repo.photos(unitId)).map((p) => p.fileId);
    await this.audit.record({ module: "inventory", entity: "Unit", entityId: unitId, action: "photos-zip", userId: me.id, after: { files: ids.length } });
    return { filename: `${u.code} - Pic & Info.zip`, entries: await this.zipEntries(u.code, ids) };
  }

  /** A folder's files as ZIP entries under `<code>/`, read one at a time while the ZIP streams (2.22, and the Layout folder 2.35). */
  async zipEntries(code: string, ids: string[]): Promise<AsyncIterable<{ name: string; data: Buffer }>> {
    const files = await this.files.names(ids);
    const safe = (x: string) => x.replace(/[\\/]/g, "_"); // a name is a name, never a path inside the ZIP
    const read = (id: string) => this.files.bytes(id);
    async function* entries() {
      const seen = new Map<string, number>();
      for (const id of ids) {
        const f = files.find((x) => x.id === id), got = f && (await read(id));
        if (!f || !got) continue;
        const n = seen.get(f.name) ?? 0;
        seen.set(f.name, n + 1);
        yield { name: `${safe(code)}/${safe(n ? f.name.replace(/(\.[^.]*)?$/, `-${n}$1`) : f.name)}`, data: got.body };
      }
    }
    return entries();
  }

  /** Your own finished uploads, images or PDFs (2.22), appended after the unit's files. */
  async add(me: CurrentUser, unitId: string, fileIds: string[]): Promise<UnitPhotoView[]> {
    this.mayFill(me);
    await this.visibleUnit(me, unitId);
    return this.put(me, unitId, fileIds);
  }

  /** Adds to the folder for a caller already allowed to: the folder's people, or a Retouch's designer with the edited photos (4.12). */
  async put(me: CurrentUser, unitId: string, fileIds: string[]): Promise<UnitPhotoView[]> {
    const ids = [...new Set(fileIds)];
    const pdfs = new Set<string>(FILE_KINDS.pdf.mimes), allowed = new Set<string>([...FILE_KINDS.image.mimes, ...pdfs]);
    const files = await this.files.names(ids);
    if (files.some((f) => !allowed.has(f.mime))) throw new BadRequestException("صور (jpg / png / webp) أو PDF بس");
    const isPdf = new Set(files.filter((f) => pdfs.has(f.mime)).map((f) => f.id));
    await this.db.$transaction(async (tx) => {
      // two uploads at once take turns: each counts the folder (the 40 cap) and places its files after the other's
      await this.repo.lockRow(unitId, tx);
      const have = await this.repo.photos(unitId, tx);
      if (have.length + ids.length > MAX_UNIT_PHOTOS) throw new BadRequestException(`الوحدة ليها لحد ${MAX_UNIT_PHOTOS} صورة`);
      await this.files.attach(me, ids, "Unit", unitId, tx);
      await tx.unitPhoto.createMany({ data: ids.map((fileId, i) => ({ unitId, fileId, position: have.length + i, pdf: isPdf.has(fileId) })) });
      await this.toDraft(unitId, tx);
      // M-03 3.1 KPI (Sara): the first upload is what's measured against the time the unit was entered (2.16)
      await tx.unit.updateMany({ where: { id: unitId, mediaUploadedAt: null }, data: { mediaUploadedAt: new Date() } });
      await this.audit.record({ module: "inventory", entity: "Unit", entityId: unitId, action: "photos-add", userId: me.id, after: { photos: ids } }, tx);
    });
    return this.view(unitId);
  }

  /** The new order; the first image becomes the main photo. */
  async reorder(me: CurrentUser, unitId: string, fileIds: string[]): Promise<UnitPhotoView[]> {
    this.mayFill(me);
    await this.visibleUnit(me, unitId);
    await this.db.$transaction(async (tx) => {
      await this.repo.lockRow(unitId, tx); // the positions are rewritten from this read: an upload or removal meanwhile waits
      const have = await this.repo.photos(unitId, tx);
      const order = photoOrder(have.map((p) => p.fileId), fileIds);
      if (!order) throw new BadRequestException("الصور اتغيرت · حدّث الصفحة وجرّب تاني");
      for (const [position, fileId] of order.entries()) await tx.unitPhoto.update({ where: { fileId }, data: { position } });
      await this.toDraft(unitId, tx);
      await this.audit.record({ module: "inventory", entity: "Unit", entityId: unitId, action: "photos-order", userId: me.id, before: { photos: have.map((p) => p.fileId) }, after: { photos: order } }, tx);
    });
    return this.list(me, unitId);
  }

  /** Off the unit (the file record stays, with the audit trail); the ones after it move up. */
  async remove(me: CurrentUser, unitId: string, fileId: string): Promise<void> {
    this.mayFill(me);
    await this.visibleUnit(me, unitId);
    await this.db.$transaction(async (tx) => {
      await this.repo.lockRow(unitId, tx); // the positions are rewritten from this read: an upload or reorder meanwhile waits
      const have = await this.repo.photos(unitId, tx);
      if (!have.some((p) => p.fileId === fileId)) throw new NotFoundException("الصورة مش موجودة");
      await tx.unitPhoto.delete({ where: { fileId } });
      for (const [position, p] of have.filter((x) => x.fileId !== fileId).entries()) await tx.unitPhoto.update({ where: { fileId: p.fileId }, data: { position } });
      await this.toDraft(unitId, tx);
      await this.audit.record({ module: "inventory", entity: "Unit", entityId: unitId, action: "photos-remove", userId: me.id, before: { photo: fileId } }, tx);
    });
  }

  /**
   * 2.31 · an Income unit's «Agreement» (M-03 «INCOME · agreement · ملف · ملف العقد»): one PDF, uploaded through
   * core/files by whoever edits units, replacing the one before (its file record stays, with the audit trail). Not on
   * the unit's PDF, so the PDF doesn't wait for Manar again. A role the field is read only or hidden for can't set it.
   */
  async setAgreement(me: CurrentUser, unitId: string, fileId: string): Promise<void> {
    if (me.fields.fixed("inventory").has("agreement")) throw new ForbiddenException("الـ Agreement مقفول على دورك");
    await this.db.$transaction(async (tx) => {
      const u = await this.repo.detail({ insider: keepsInventory(me.grants), staleBefore: new Date(0) }, unitId, tx);
      if (!u) throw new NotFoundException(NO_UNIT);
      if (u.type !== "Income") throw new BadRequestException("الـ Agreement لوحدات الـ Income بس");
      const [f] = await this.files.names([fileId]);
      if (f && !(FILE_KINDS.pdf.mimes as readonly string[]).includes(f.mime)) throw new BadRequestException("الـ Agreement ملف PDF");
      await this.files.attach(me, [fileId], "Unit", unitId, tx);
      await tx.unit.update({ where: { id: unitId }, data: { agreementFileId: fileId } });
      await this.audit.record({ module: "inventory", entity: "Unit", entityId: unitId, action: "agreement", userId: me.id, before: { agreementFileId: u.agreementFileId }, after: { agreementFileId: fileId } }, tx);
    });
  }

  /** 2.31 · a short link to the Agreement, for whoever sees the unit and the field (M-09). */
  async agreementUrl(me: CurrentUser, unitId: string): Promise<string> {
    if (me.fields.hidden("inventory").has("agreement")) throw new ForbiddenException("مش مسموح لك تشوف الـ Agreement");
    const u = await this.repo.detail({ insider: keepsInventory(me.grants), staleBefore: new Date(0) }, unitId);
    if (!u) throw new NotFoundException(NO_UNIT);
    if (!u.agreementFileId) throw new NotFoundException("مفيش Agreement مترفع للوحدة دي");
    return (await this.files.downloadUrl(u.agreementFileId)).url;
  }

  /** M-03 Q19: the PDF and slide are made from the photos, so new photos (or a new order) wait for Manar's confirm again. */
  private toDraft(unitId: string, tx: Prisma.TransactionClient) {
    return tx.unit.update({ where: { id: unitId }, data: { pdfStatus: "draft" } });
  }

  /** 2.22: the folder's uploaders are the inventory's editors and the inventory team, who only have «view» in the roles. */
  private mayFill(me: CurrentUser) {
    if (!fillsUnitFolder(me.roles, me.grants)) throw new ForbiddenException("مش مسموح لك ترفع أو تمسح في فولدر الوحدة");
  }

  /** The same rule as the unit itself: archived units are gone, drafts are for the inventory team (Q15) — Sara and Marwa too, who upload them. */
  private async visibleUnit(me: CurrentUser, unitId: string) {
    const u = await this.repo.detail({ insider: fillsUnitFolder(me.roles, me.grants), staleBefore: new Date(0) }, unitId);
    if (!u) throw new NotFoundException(NO_UNIT);
    return u;
  }
}
