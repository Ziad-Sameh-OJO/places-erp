import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Res, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import { DocTemplateInput, EntityPatch, HolidayInput, NewEntity, HolidayRow, Id, SettingKeyParam, StampInput, type SettingKey } from "@places/contracts";
import { DOC_KINDS, localDate, type DocKind } from "@places/domain";
import { z } from "zod";
import { DocumentsService, sendPdf } from "../../core/documents/documents.service";
import { DocumentsSetupService } from "./documents-setup.service";
import { ZodPipe } from "../../core/http/zod.pipe";
import { sendXlsx } from "../../core/http/excel";
import { IMPORT_MAX_BYTES, parseSheet, preview, type UploadedSheet } from "../../core/http/import";
import { Part, Requires, SignedIn } from "../../core/authz/requires.decorator";
import { Me, type CurrentUser } from "../../core/auth/current-user.decorator";
import { SettingsService } from "./settings.service";

/** «لحد» empty = a one-day holiday (1.29: holidays are ranges). */
const HOLIDAY_COLUMNS = { from: "من", to: "لحد", label: "الإجازة" };
const DocKindParam = z.enum(DOC_KINDS);
const sheet = FileInterceptor("file", { limits: { fileSize: IMPORT_MAX_BYTES, files: 1 } });

/**
 * Everybody reads the lists (every form needs them); «master: edit» changes them, or per list whom the admin picks (#186).
 * Client 16/12 (Nancy): «تعديل الإعدادات» is a part (@Part on the «master: edit» endpoints; PUT :key reads it in the
 * service); the reads every page needs (GET /settings, stages, holidays) stay open.
 */
@Controller("settings")
export class SettingsController {
  constructor(private readonly settings: SettingsService, private readonly docs: DocumentsSetupService, private readonly pdf: DocumentsService) {}

  @Get() @SignedIn()
  all(@Me() me: CurrentUser) { return this.settings.forReader(me); }

  @Get("stages") @SignedIn()
  stages() { return this.settings.stages(); }

  @Get("holidays") @SignedIn()
  holidays() { return this.settings.holidays(); }

  @Post("holidays") @Requires("master", "edit") @Part("master", "btnEdit")
  addHoliday(@Me() me: CurrentUser, @Body(new ZodPipe(HolidayInput)) b: HolidayInput) { return this.settings.addHoliday(me, b); }

  @Put("holidays/:id") @Requires("master", "edit") @Part("master", "btnEdit")
  updateHoliday(@Me() me: CurrentUser, @Param("id", new ZodPipe(Id)) id: string, @Body(new ZodPipe(HolidayInput)) b: HolidayInput) { return this.settings.updateHoliday(me, id, b); }

  /** The empty sheet with the right headers, so people fill the template instead of guessing column names. */
  @Get("holidays/import/template") @Requires("master", "edit") @Part("master", "btnEdit")
  holidaysTemplate(@Res() res: Response) {
    return sendXlsx(res, "قالب الإجازات الرسمية.xlsx", Object.values(HOLIDAY_COLUMNS).map((header) => ({ header, value: () => "", width: 24 })), []);
  }

  /** Step 1: the sheet's rows and errors, nothing saved. */
  @Post("holidays/import/preview") @Requires("master", "edit") @Part("master", "btnEdit") @UseInterceptors(sheet) @HttpCode(200)
  async previewHolidays(@UploadedFile() file?: UploadedSheet) {
    return preview(await parseSheet(file, HOLIDAY_COLUMNS, HolidayRow, (r) => `${r.from}|${r.to}`));
  }

  /** Step 2 («تأكيد»): the same file again, saved only if it has no errors. */
  @Post("holidays/import") @Requires("master", "edit") @Part("master", "btnEdit") @UseInterceptors(sheet) @HttpCode(200)
  async importHolidays(@Me() me: CurrentUser, @UploadedFile() file?: UploadedSheet) {
    return this.settings.importHolidays(me, await parseSheet(file, HOLIDAY_COLUMNS, HolidayRow, (r) => `${r.from}|${r.to}`));
  }

  @Delete("holidays/:id") @Requires("master", "edit") @Part("master", "btnEdit") @HttpCode(204)
  removeHoliday(@Me() me: CurrentUser, @Param("id", new ZodPipe(Id)) id: string) { return this.settings.removeHoliday(me, id); }

  @Get("list-editors/options") @Requires("access", "edit")
  listEditorOptions() { return this.settings.listEditorOptions(); }

  /* ---- 12.12 · the stamp and signature, the entities, the document templates ---- */

  // the templates' tab and the stamp's tab both read it
  @Get("documents") @Requires("master", "view") @Part("master", "tabTemplates", "tabStamp")
  documents() { return this.docs.setup(); }

  /** «master: edit» reaches it; the service lets only the Super Admin through. Declared before `:key`, which would catch it. */
  @Put("stamp") @Requires("master", "edit") @Part("master", "btnEdit") @HttpCode(204)
  stamp(@Me() me: CurrentUser, @Body(new ZodPipe(StampInput)) b: StampInput) { return this.docs.setStamp(me, b); }

  /** client 2/12: another company claims can go out under, and a name corrected — the Office Manager / finance. */
  @Post("entities") @Requires("master", "edit") @Part("master", "btnEdit")
  addEntity(@Me() me: CurrentUser, @Body(new ZodPipe(NewEntity)) b: NewEntity) { return this.docs.addEntity(me, b.name); }

  @Put("entities/:id/name") @Requires("master", "edit") @Part("master", "btnEdit") @HttpCode(204)
  renameEntity(@Me() me: CurrentUser, @Param("id", new ZodPipe(Id)) id: string, @Body(new ZodPipe(NewEntity)) b: NewEntity) { return this.docs.renameEntity(me, id, b.name); }

  @Put("entities/:id") @Requires("master", "edit") @Part("master", "btnEdit") @HttpCode(204)
  entity(@Me() me: CurrentUser, @Param("id", new ZodPipe(Id)) id: string, @Body(new ZodPipe(EntityPatch)) b: EntityPatch) { return this.docs.setEntity(me, id, b); }

  @Put("templates/:kind") @Requires("master", "edit") @Part("master", "btnEdit") @HttpCode(204)
  template(@Me() me: CurrentUser, @Param("kind", new ZodPipe(DocKindParam)) kind: DocKind, @Body(new ZodPipe(DocTemplateInput)) b: DocTemplateInput) { return this.docs.setTemplate(me, kind, b); }

  /** «رجّع الافتراضي» */
  @Delete("templates/:kind") @Requires("master", "edit") @Part("master", "btnEdit") @HttpCode(204)
  resetTemplate(@Me() me: CurrentUser, @Param("kind", new ZodPipe(DocKindParam)) kind: DocKind) { return this.docs.setTemplate(me, kind, null); }

  /** «شوف شكلها»: the saved template on a made-up claim, with the stamp, as the PDF. */
  @Get("templates/:kind/preview") @Requires("master", "view") @Part("master", "tabTemplates")
  async preview(@Param("kind", new ZodPipe(DocKindParam)) kind: DocKind, @Res() res: Response) {
    const today = localDate(new Date()); // Cairo's day: the UTC one is yesterday until 2 am
    const { title, html } = await this.docs.render(kind, { no: kind === "claim" ? "CL-000" : "RC-000", claimNo: "CL-000", date: today, entityId: "places", company: "شركة النيل للتكنولوجيا",
      unit: "P-101", unitInfo: "Mivida Business Park · مبنى B4 · الدور 2 · 95 م² · متشطب", amount: "100000.00", kind: "عمولة تأجير", einvoiceNo: "EG-2026-000000",
      contractNo: "C-000", installment: "القسط 1 من 12" });
    sendPdf(res, `${title} · معاينة.pdf`, await this.pdf.pdf(html));
  }

  /** Who may save depends on the key and, for a list, on its own editors (#186): SettingsService.change decides, denying by default. */
  @Put(":key") @SignedIn()
  set(@Me() me: CurrentUser, @Param("key", new ZodPipe(SettingKeyParam)) key: SettingKey, @Body() body: { value: unknown }) {
    return this.settings.change(me, key, body?.value);
  }
}
