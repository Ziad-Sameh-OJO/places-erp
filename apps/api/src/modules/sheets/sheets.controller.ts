import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import { FolderInput, Id, SeatProfitQuery, SheetCellInput, SheetColumnDueInput, SheetColumnInput, SheetColumnRoleInput, SheetColumnMove, SheetColumnRename, SheetFileId, SheetFileIds, type SheetRowView } from "@places/contracts";
import { ZodPipe } from "../../core/http/zod.pipe";
import { sendXlsx } from "../../core/http/excel";
import { Part, Requires } from "../../core/authz/requires.decorator";
import { Me, type CurrentUser } from "../../core/auth/current-user.decorator";
import { SheetsService } from "./sheets.service";

/**
 * «Seats» over HTTP (client 29/11): each part checks its own module in the M-09 matrix. Client 16/12 (Nancy): each
 * section and button of the page is a part of its module too (@Part); the dates for the Dashboard are its card's.
 */
@Controller("sheets")
export class SheetsController {
  constructor(private readonly sheets: SheetsService) {}

  // «الحسابات»: the accountant's free grid
  @Get("accounts") @Requires("sheets_accounts", "view") @Part("sheets_accounts", "secGrid")
  grid() { return this.sheets.grid(); }

  /** finance, client 2/12 «مواعيد Seats»: the dates coming up, for the Places dashboard's card */
  @Get("accounts/due") @Requires("sheets_accounts", "view") @Part("home", "dashSeats")
  due() { return this.sheets.due(); }

  @Put("accounts/columns/:id/due") @Requires("sheets_accounts", "edit") @Part("sheets_accounts", "btnEdit")
  setColumnDue(@Me() me: CurrentUser, @Param("id", new ZodPipe(Id)) id: string, @Body(new ZodPipe(SheetColumnDueInput)) body: SheetColumnDueInput) { return this.sheets.setColumnDue(me, id, body.due); }

  /** finance 2/12 «الربحية»: every building's profit over `?period=2026-12|2026-Q4|2026`, and this month / quarter / year */
  @Get("accounts/profit") @Requires("sheets_accounts", "view") @Part("sheets_accounts", "secProfit")
  profit(@Query(new ZodPipe(SeatProfitQuery)) q: SeatProfitQuery) { return this.sheets.profit(q.period); }

  @Put("accounts/columns/:id/role") @Requires("sheets_accounts", "edit") @Part("sheets_accounts", "btnEdit")
  setColumnRole(@Me() me: CurrentUser, @Param("id", new ZodPipe(Id)) id: string, @Body(new ZodPipe(SheetColumnRoleInput)) body: SheetColumnRoleInput) { return this.sheets.setColumnRole(me, id, body.role); }

  @Get("accounts/export") @Requires("sheets_accounts", "export") @Part("sheets_accounts", "btnExport")
  async export(@Me() me: CurrentUser, @Res() res: Response) {
    const { columns, rows } = await this.sheets.exportGrid(me);
    await sendXlsx(res, "الحسابات.xlsx", columns.map((c) => ({
      header: c.name, width: 18,
      // numbers go out as numbers so Excel can add them up; dates and text as typed
      value: (r: SheetRowView) => (c.type === "number" && r.cells[c.id] ? Number(r.cells[c.id]) : r.cells[c.id]),
    })), rows, "الحسابات");
  }

  @Post("accounts/columns") @Requires("sheets_accounts", "create") @Part("sheets_accounts", "btnAdd")
  addColumn(@Me() me: CurrentUser, @Body(new ZodPipe(SheetColumnInput)) body: SheetColumnInput) { return this.sheets.addColumn(me, body); }

  @Patch("accounts/columns/:id") @Requires("sheets_accounts", "edit") @Part("sheets_accounts", "btnEdit")
  renameColumn(@Me() me: CurrentUser, @Param("id", new ZodPipe(Id)) id: string, @Body(new ZodPipe(SheetColumnRename)) body: SheetColumnRename) { return this.sheets.renameColumn(me, id, body.name); }

  @Post("accounts/columns/:id/move") @Requires("sheets_accounts", "edit") @Part("sheets_accounts", "btnEdit") @HttpCode(200)
  moveColumn(@Me() me: CurrentUser, @Param("id", new ZodPipe(Id)) id: string, @Body(new ZodPipe(SheetColumnMove)) body: SheetColumnMove) { return this.sheets.moveColumn(me, id, body.by); }

  @Delete("accounts/columns/:id") @Requires("sheets_accounts", "delete") @Part("sheets_accounts", "btnDelete") @HttpCode(204)
  removeColumn(@Me() me: CurrentUser, @Param("id", new ZodPipe(Id)) id: string) { return this.sheets.removeColumn(me, id); }

  @Post("accounts/rows") @Requires("sheets_accounts", "create") @Part("sheets_accounts", "btnAdd")
  addRow(@Me() me: CurrentUser) { return this.sheets.addRow(me); }

  @Patch("accounts/rows/:id") @Requires("sheets_accounts", "edit") @Part("sheets_accounts", "btnEdit")
  setCell(@Me() me: CurrentUser, @Param("id", new ZodPipe(Id)) id: string, @Body(new ZodPipe(SheetCellInput)) body: SheetCellInput) { return this.sheets.setCell(me, id, body); }

  @Delete("accounts/rows/:id") @Requires("sheets_accounts", "delete") @Part("sheets_accounts", "btnDelete") @HttpCode(204)
  removeRow(@Me() me: CurrentUser, @Param("id", new ZodPipe(Id)) id: string) { return this.sheets.removeRow(me, id); }

  // «الفولدرز»
  @Get("folders") @Requires("sheets_folders", "view") @Part("sheets_folders", "secFolders")
  folders() { return this.sheets.folders(); }

  @Post("folders") @Requires("sheets_folders", "create") @Part("sheets_folders", "btnAdd")
  addFolder(@Me() me: CurrentUser, @Body(new ZodPipe(FolderInput)) body: FolderInput) { return this.sheets.addFolder(me, body); }

  @Patch("folders/:id") @Requires("sheets_folders", "edit") @Part("sheets_folders", "btnEdit")
  renameFolder(@Me() me: CurrentUser, @Param("id", new ZodPipe(Id)) id: string, @Body(new ZodPipe(FolderInput)) body: FolderInput) { return this.sheets.renameFolder(me, id, body); }

  @Delete("folders/:id") @Requires("sheets_folders", "delete") @Part("sheets_folders", "btnDelete") @HttpCode(204)
  removeFolder(@Me() me: CurrentUser, @Param("id", new ZodPipe(Id)) id: string) { return this.sheets.removeFolder(me, id); }

  @Get("folders/:id/files") @Requires("sheets_folders", "view") @Part("sheets_folders", "secFolders")
  folderFiles(@Param("id", new ZodPipe(Id)) id: string) { return this.sheets.folderFiles(id); }

  @Post("folders/:id/files") @Requires("sheets_folders", "create") @Part("sheets_folders", "btnAdd")
  addFiles(@Me() me: CurrentUser, @Param("id", new ZodPipe(Id)) id: string, @Body(new ZodPipe(SheetFileIds)) body: SheetFileIds) { return this.sheets.addFiles(me, id, body.fileIds); }

  @Get("folders/:id/files/:fileId") @Requires("sheets_folders", "view") @Part("sheets_folders", "secFolders")
  fileLink(@Param("id", new ZodPipe(Id)) id: string, @Param("fileId", new ZodPipe(Id)) fileId: string, @Query("open") open?: string) { return this.sheets.fileLink(id, fileId, open === "1"); }

  @Delete("folders/:id/files/:fileId") @Requires("sheets_folders", "delete") @Part("sheets_folders", "btnDelete") @HttpCode(204)
  removeFile(@Me() me: CurrentUser, @Param("id", new ZodPipe(Id)) id: string, @Param("fileId", new ZodPipe(Id)) fileId: string) { return this.sheets.removeFile(me, id, fileId); }

  // «الكومباني بروفايل»: everyone sees and downloads it; marketing (and the heads) put up a new version
  @Get("profile") @Requires("sheets_profile", "view") @Part("sheets_profile", "secProfile")
  profile() { return this.sheets.profile("company"); }

  @Put("profile") @Requires("sheets_profile", "edit") @Part("sheets_profile", "btnUpload")
  uploadProfile(@Me() me: CurrentUser, @Body(new ZodPipe(SheetFileId)) body: SheetFileId) { return this.sheets.uploadProfile(me, "company", body.fileId); }

  @Get("profile/file") @Requires("sheets_profile", "view") @Part("sheets_profile", "secProfile")
  profileLink() { return this.sheets.profileLink("company"); }

  // «Availability» (client 29/11): the units' availability file, «زي الكومباني بروفايل» — same permission, same rules
  @Get("availability") @Requires("sheets_profile", "view") @Part("sheets_profile", "secAvailability")
  availability() { return this.sheets.profile("availability"); }

  @Put("availability") @Requires("sheets_profile", "edit") @Part("sheets_profile", "btnUpload")
  uploadAvailability(@Me() me: CurrentUser, @Body(new ZodPipe(SheetFileId)) body: SheetFileId) { return this.sheets.uploadProfile(me, "availability", body.fileId); }

  @Get("availability/file") @Requires("sheets_profile", "view") @Part("sheets_profile", "secAvailability")
  availabilityLink() { return this.sheets.profileLink("availability"); }
}
