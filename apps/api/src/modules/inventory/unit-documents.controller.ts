import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Res } from "@nestjs/common";
import { ListOfOptionsInput, PdfConfirmInput, PdfRowsInput } from "@places/contracts";
import { ZodPipe } from "../../core/http/zod.pipe";
import type { Response } from "express";
import { Part, Requires } from "../../core/authz/requires.decorator";
import { Me, type CurrentUser } from "../../core/auth/current-user.decorator";
import { UnitDocumentsService } from "./unit-documents.service";

/**
 * 2.8 · 2.23 · the unit's PDF and slide, each also as PowerPoint (whoever sees the unit), and Manar's confirm (`approve`, Q15).
 * Client 16/12 (Nancy): the drawer's «PDF & slide» tab and its confirm are parts of their own.
 */
@Controller("inventory/units/:id")
export class UnitDocumentsController {
  constructor(private readonly docs: UnitDocumentsService) {}

  // client 11/12: «?location=0» leaves the unit's Location out (not every client gets it), as in the List of options
  @Get("pdf")
  @Requires("inventory", "view")
  @Part("inventory", "drawerPdf")
  pdf(@Me() me: CurrentUser, @Param("id") id: string, @Query("location") loc: string | undefined, @Res() res: Response) {
    return this.send(res, this.docs.render(me, id, "pdf", "pdf", loc !== "0"));
  }

  /** 2.25 · the cover and the specs page, small, in the PDF tab */
  @Get("pdf/preview")
  @Requires("inventory", "view")
  @Part("inventory", "drawerPdf")
  preview(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.docs.preview(me, id);
  }

  @Get("slide")
  @Requires("inventory", "view")
  @Part("inventory", "drawerPdf")
  slide(@Me() me: CurrentUser, @Param("id") id: string, @Query("location") loc: string | undefined, @Res() res: Response) {
    return this.send(res, this.docs.render(me, id, "slide", "pdf", loc !== "0"));
  }

  @Get("pdf/pptx")
  @Requires("inventory", "view")
  @Part("inventory", "drawerPdf")
  pdfPptx(@Me() me: CurrentUser, @Param("id") id: string, @Query("location") loc: string | undefined, @Res() res: Response) {
    return this.send(res, this.docs.render(me, id, "pdf", "pptx", loc !== "0"));
  }

  @Get("slide/pptx")
  @Requires("inventory", "view")
  @Part("inventory", "drawerPdf")
  slidePptx(@Me() me: CurrentUser, @Param("id") id: string, @Query("location") loc: string | undefined, @Res() res: Response) {
    return this.send(res, this.docs.render(me, id, "slide", "pptx", loc !== "0"));
  }

  @Post("pdf/confirm")
  @HttpCode(204)
  @Requires("inventory", "approve")
  @Part("inventory", "btnPdfConfirm")
  confirm(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(PdfConfirmInput)) body: PdfConfirmInput) {
    return this.docs.confirm(me, id, body.seen);
  }

  /** client 11/12 · the spec rows Manar takes out of this unit's file (her `approve`, the PDF's confirm) */
  @Put("pdf/rows")
  @Requires("inventory", "approve")
  @Part("inventory", "btnPdfConfirm") // the rows she takes out come with her confirm (same screen, same people)
  rows(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(PdfRowsInput)) body: PdfRowsInput) {
    return this.docs.setUnitRows(me, id, body.hidden);
  }

  private send(res: Response, doc: Promise<{ name: string; mime: string; body: Buffer }>) {
    return sendDoc(res, doc);
  }
}

/** M-03 6.1 «list of options as pdf»: the picked units in one file (whoever sees units; each one checked like its own PDF). */
@Controller("inventory/unit-lists")
export class UnitListsController {
  constructor(private readonly docs: UnitDocumentsService) {}

  @Post()
  @HttpCode(200)
  @Requires("inventory", "view")
  @Part("inventory", "secOptions") // the sheet's List of options (a lead's own list goes through /leads)
  list(@Me() me: CurrentUser, @Body(new ZodPipe(ListOfOptionsInput)) body: ListOfOptionsInput, @Res() res: Response) {
    return sendDoc(res, this.docs.renderList(me, body));
  }
}

/** The PDF opens in the browser; the PowerPoint downloads. */
export async function sendDoc(res: Response, doc: Promise<{ name: string; mime: string; body: Buffer }>) {
  const { name, mime, body } = await doc;
  res.setHeader("Content-Type", mime);
  res.setHeader("Content-Disposition", `${mime === "application/pdf" ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.end(body);
}

/** client 11/12 · the spec rows taken out of every unit's file: Manar's (`approve`) */
@Controller("inventory/pdf-rows")
export class PdfRowsController {
  constructor(private readonly docs: UnitDocumentsService) {}

  @Get()
  @Requires("inventory", "approve")
  @Part("inventory", "btnPdfConfirm")
  get() {
    return this.docs.allRows();
  }

  @Put()
  @Requires("inventory", "approve")
  @Part("inventory", "btnPdfConfirm")
  set(@Me() me: CurrentUser, @Body(new ZodPipe(PdfRowsInput)) body: PdfRowsInput) {
    return this.docs.setAllRows(me, body.hidden);
  }
}
