import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { PrismaClient } from "@places/db";
import { keepsInventory, pdfRowsProblem } from "@places/domain";
import { PRISMA } from "../../core/database/database.module";
import { AuditService } from "../../core/audit/audit.service";
import { DocumentsService } from "../../core/documents/documents.service";
import { FilesService } from "../../core/files/files.service";
import { NotificationsService } from "../../core/notifications/notifications.service";
import type { CurrentUser } from "../../core/auth/current-user.decorator";
import { InventoryRepository } from "./inventory.repository";
import { InventoryService } from "./inventory.service";
import type { ListOfOptionsInput, PdfRowsView, UnitPdfPreview } from "@places/contracts";
import { type ListUnit, type Photo, deckName, listDeckHtml, listDeckPptx, listName, unitDeckHtml, unitDeckPptx, unitPreviewPages } from "./unit-pdf";

/**
 * 2.8 · M-03 2.2 (15) · (19): the unit's PDF and slide are made by the system from its current sheet and photos — so
 * they are always the latest, and nobody can change them by hand. Manar confirms; only then does the unit reach the
 * sales (Q15). Any edit of the data or the photos sends it back to her (the unit service and the photos service).
 */
const HIDDEN_ROWS = "unitPdfHiddenRows";

@Injectable()
export class UnitDocumentsService {
  constructor(
    @Inject(PRISMA) private readonly db: PrismaClient,
    private readonly repo: InventoryRepository,
    private readonly units: InventoryService,
    private readonly docs: DocumentsService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * 2.23 · the PDF or the slide (16:9, the client's design) as a PDF or a PowerPoint, for whoever may see the unit (a
   * draft only for the inventory team, Q15). Its photos are the Pic & Info folder's, in its order (never its PDFs).
   */
  async render(me: CurrentUser, unitId: string, kind: "pdf" | "slide", format: "pdf" | "pptx" = "pdf", location = true): Promise<{ name: string; mime: string; body: Buffer }> {
    const { u, photos, hide } = await this.unit(me, unitId);
    const name = deckName(u, kind);
    return format === "pptx"
      ? { name: `${name}.pptx`, mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", body: await unitDeckPptx(u, photos, kind, location, hide) }
      : { name: `${name}.pdf`, mime: "application/pdf", body: await this.docs.pdf(unitDeckHtml(u, photos, kind, location, hide), new Date(), { slide: true }) };
  }

  /**
   * M-03 6.1 «list of options as pdf»: the picked units, in the order picked, as one file. Each unit is read the way
   * its own PDF is (`units.get`): one the person may not see (a draft for the sales, Q15) stops the whole list.
   */
  async renderList(me: CurrentUser, b: ListOfOptionsInput): Promise<{ name: string; mime: string; body: Buffer }> {
    const units: ListUnit[] = [];
    for (const id of b.unitIds) units.push(await this.unit(me, id)); // one at a time: every unit's photos are in memory
    const name = listName(units.length, b.client);
    const logo = b.clientLogoFileId ? await this.clientLogo(me, b.clientLogoFileId) : undefined;
    return b.format === "pptx"
      ? { name: `${name}.pptx`, mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", body: await listDeckPptx(units, b.kind, b.client, logo, b.location, me.name) }
      : { name: `${name}.pdf`, mime: "application/pdf", body: await this.docs.pdf(listDeckHtml(units, b.kind, b.client, logo, b.location, me.name), new Date(), { slide: true }) };
  }

  /** The client company's logo for the cover: an image the person uploaded themselves and finished (not anyone's file). */
  private async clientLogo(me: CurrentUser, fileId: string): Promise<Photo> {
    const f = await this.db.file.findFirst({ where: { id: fileId, uploadedById: me.id, status: "READY" }, select: { mime: true } });
    if (!f?.mime.startsWith("image/")) throw new BadRequestException("لوجو الشركة لازم يكون صورة إنت رفعتها");
    const src = await this.files.dataUrl(fileId);
    if (!src) throw new BadRequestException("اللوجو مش متاح دلوقتي · ارفعه تاني");
    return src;
  }

  /**
   * 2.25 · the small preview of the PDF's cover and specs page, drawn from the unit as it is now (so an edit shows at
   * once) and as the person may see it (field permissions, M-09).
   */
  async preview(me: CurrentUser, unitId: string): Promise<UnitPdfPreview> {
    const { u, photos, hide } = await this.unit(me, unitId, 1);
    return { pages: unitPreviewPages(u, photos, hide) };
  }

  /** The unit as the person may see it, with its Pic & Info photos in order (never its PDFs); `max` = the first ones only. */
  private async unit(me: CurrentUser, unitId: string, max?: number): Promise<ListUnit> {
    const u = await this.units.get(me, unitId);
    const ids = (await this.repo.photos(unitId)).filter((p) => !p.pdf).map((p) => p.fileId).slice(0, max);
    // a photo storage can't give back is left out: the document still comes out
    const photos = (await Promise.all(ids.map((id) => this.files.dataUrl(id)))).filter((p): p is Photo => !!p && p.startsWith("data:image/"));
    return { u, photos, hide: new Set([...(await this.allRows()).hidden, ...u.pdfHidden]) };
  }

  /** client 11/12 · the spec rows taken out of every unit's file (Setting `unitPdfHiddenRows`) */
  async allRows(): Promise<PdfRowsView> {
    const s = await this.db.setting.findUnique({ where: { key: HIDDEN_ROWS } });
    return { hidden: Array.isArray(s?.value) ? s.value.filter((k): k is string => typeof k === "string") : [] };
  }

  /** client 11/12 · Manar (approve) takes rows out of every unit's file, or puts them back; audited */
  async setAllRows(me: CurrentUser, hidden: string[]): Promise<PdfRowsView> {
    const bad = pdfRowsProblem(hidden);
    if (bad) throw new BadRequestException(bad);
    await this.db.$transaction(async (tx) => {
      const before = await tx.setting.findUnique({ where: { key: HIDDEN_ROWS } });
      await tx.setting.upsert({ where: { key: HIDDEN_ROWS }, create: { key: HIDDEN_ROWS, value: hidden }, update: { value: hidden } });
      await this.audit.record({ module: "inventory", entity: "Setting", entityId: HIDDEN_ROWS, action: "pdf-rows", userId: me.id, before: { hidden: before?.value ?? [] }, after: { hidden } }, tx);
    });
    return { hidden };
  }

  /** client 11/12 · Manar takes rows out of one unit's file (a unit she may see); audited */
  async setUnitRows(me: CurrentUser, unitId: string, hidden: string[]): Promise<PdfRowsView> {
    const bad = pdfRowsProblem(hidden);
    if (bad) throw new BadRequestException(bad);
    const u = await this.units.get(me, unitId);
    await this.db.$transaction(async (tx) => {
      await tx.unit.update({ where: { id: unitId }, data: { pdfHidden: hidden } });
      await this.audit.record({ module: "inventory", entity: "Unit", entityId: unitId, action: "pdf-rows", userId: me.id, before: { hidden: u.pdfHidden }, after: { hidden } }, tx);
    });
    return { hidden };
  }

  /**
   * Q15: Manar's confirm publishes the unit to the sales; marketing and sales hear of it (the demo's pdfConfirm). Under
   * the unit's row lock, so two confirms can't both publish; `seen` (Q19): an edit since her screen loaded is looked at first.
   */
  async confirm(me: CurrentUser, unitId: string, seen?: string): Promise<void> {
    const u = await this.db.$transaction(async (tx) => {
      await this.repo.lockRow(unitId, tx);
      const unit = await this.repo.detail({ insider: keepsInventory(me.grants), staleBefore: new Date(0) }, unitId, tx);
      if (!unit) throw new NotFoundException("الوحدة مش موجودة");
      if (unit.pdfStatus === "confirmed") throw new BadRequestException("الـ PDF ده اتعمله Confirm قبل كده");
      if (seen && Date.parse(seen) !== unit.updatedAt.getTime()) throw new ConflictException("الوحدة اتعدلت وإنت فاتحها · راجع الـ PDF تاني وبعدين اعمل Confirm");
      await tx.unit.update({ where: { id: unitId }, data: { pdfStatus: "confirmed" } });
      await this.audit.record({ module: "inventory", entity: "Unit", entityId: unitId, action: "pdf-confirm", userId: me.id, before: { pdfStatus: "draft" }, after: { pdfStatus: "confirmed" } }, tx);
      return unit;
    });
    await this.notifications.notify({ event: "unit.published", link: `/inventory?unit=${u.id}`, text: `الوحدة ${u.code} (${u.project}) اتنشرت · جاهزة للسيلز والحملات` });
  }
}
