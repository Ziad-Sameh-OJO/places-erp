import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import { InventoryAgentInput, OwnerUpdateInput, RentDatesInput, RentedInput, UnitLocationInput, WebsiteAdInput, UnitFilters, UnitInput, type UnitRow, CompanyAgentsInput } from "@places/contracts";
import { localDate } from "@places/domain";
import { ZodPipe } from "../../core/http/zod.pipe";
import { type ExcelColumn, sendXlsx } from "../../core/http/excel";
import { Part, Requires } from "../../core/authz/requires.decorator";
import { Me, type CurrentUser } from "../../core/auth/current-user.decorator";
import { InventoryService } from "./inventory.service";

const STATUS: Record<UnitRow["status"], string> = { available: "Available", rented: "Rented", sold: "Sold" };

/**
 * HTTP only: validate, check the permission (Q18: adding and editing is Manar's and Randa's), call the service.
 * Client 16/12 (Nancy): every tab, section and button of the sheet and the drawer is a part of its own (`@Part`, on the
 * same action as the endpoint, so nobody's access changes until a role or a person closes it); the sheet's tabs are
 * checked in the service (one list serves them all).
 */
@Controller("inventory/units")
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Get()
  @Requires("inventory", "view")
  list(@Me() me: CurrentUser, @Query(new ZodPipe(UnitFilters)) f: UnitFilters) {
    return this.inventory.list(me, f);
  }

  // before ":id", so these aren't read as a unit id
  @Get("summary")
  @Requires("inventory", "view")
  @Part("inventory", "secTiles") // the sheet's number tiles (the dashboard's overview reads the summary in the service)
  summary(@Me() me: CurrentUser) {
    return this.inventory.summary(me);
  }

  /** client 14/12 · the inventory summary on Manar's dashboard */
  @Get("overview")
  @Requires("inventory", "view")
  overview(@Me() me: CurrentUser) {
    return this.inventory.overview(me);
  }

  /**
   * 2.28 · «تصدير الوحدات»: the demo's columns (ui.js `cols.units`); a column on a field hidden from the reader isn't in
   * the file (M-09, the service blanks the values too).
   */
  @Get("export")
  @Requires("inventory", "export")
  @Part("inventory", "btnExport")
  async export(@Me() me: CurrentUser, @Query(new ZodPipe(UnitFilters)) f: UnitFilters, @Res() res: Response) {
    const hidden = me.fields.hidden("inventory");
    const cols: (ExcelColumn<UnitRow> & { field?: string })[] = [
      { header: "Code", value: (u) => u.code },
      { header: "Type", value: (u) => (u.alsoType ? `${u.type} + ${u.alsoType}` : u.type) },
      { header: "Project", value: (u) => u.project, width: 26 },
      { field: "area", header: "Area", value: (u) => u.area, width: 18 },
      { field: "space", header: "Space", value: (u) => u.space },
      { field: "floor", header: "Floor", value: (u) => u.floor },
      { field: "condition", header: "Condition", value: (u) => u.condition, width: 16 },
      { field: "totalPrice", header: "Total", value: (u) => (u.totalPrice == null ? null : Number(u.totalPrice)), width: 16 },
      { field: "agent", header: "Agent", value: (u) => u.agent?.name, width: 20 },
      { header: "Status", value: (u) => STATUS[u.status] },
      { field: "lastOwnerUpdateAt", header: "Last update", value: (u) => (u.lastOwnerUpdateAt ? localDate(new Date(u.lastOwnerUpdateAt)) : null) }, // the Cairo day,
    ];
    await sendXlsx(res, "الوحدات.xlsx", cols.filter((c) => !c.field || !hidden.has(c.field)), await this.inventory.exportRows(me, f), "الوحدات");
  }

  @Get("tabs")
  @Requires("inventory", "view")
  tabs(@Me() me: CurrentUser, @Query(new ZodPipe(UnitFilters)) f: UnitFilters) {
    return this.inventory.sheetTabs(me, f);
  }

  @Get("options")
  @Requires("inventory", "view")
  options() {
    return this.inventory.options();
  }

  @Get(":id")
  @Requires("inventory", "view")
  get(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.inventory.get(me, id);
  }

  @Post()
  @Requires("inventory", "create")
  @Part("inventory", "btnNew")
  create(@Me() me: CurrentUser, @Body(new ZodPipe(UnitInput)) body: UnitInput) {
    return this.inventory.create(me, body);
  }

  @Put(":id")
  @Requires("inventory", "edit")
  @Part("inventory", "btnEdit", "btnComplete") // «تعديل البيانات» and «استكمال الناقص» open the same form
  update(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(UnitInput)) body: UnitInput) {
    return this.inventory.update(me, id, body);
  }

  /** 2.29 · «ابديت مع المالك النهارده» (the people who edit units, like the demo's button) */
  @Post(":id/owner-update")
  @HttpCode(200)
  @Requires("inventory", "edit")
  @Part("inventory", "btnOwnerUpdate")
  ownerUpdate(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(OwnerUpdateInput)) body: OwnerUpdateInput) {
    return this.inventory.ownerUpdate(me, id, body);
  }

  /** Client 29/11 · «اتأجرت» (rented outside us, found in the owner follow-up): Manar only, checked by the service */
  @Post(":id/rented")
  @HttpCode(200)
  @Requires("inventory", "edit")
  @Part("inventory", "btnMarkClosed")
  markRented(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(RentedInput)) body: RentedInput) {
    return this.inventory.markRented(me, id, body);
  }

  /** client 14/12 · a Resale sold outside us → «Rented / Sold» (Manar, checked by the service); DELETE undoes it */
  @Post(":id/sold")
  @HttpCode(200)
  @Requires("inventory", "edit")
  @Part("inventory", "btnMarkClosed")
  markSold(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.inventory.markSold(me, id, true);
  }

  @Delete(":id/sold")
  @Requires("inventory", "edit")
  @Part("inventory", "btnMarkClosed")
  markUnsold(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.inventory.markSold(me, id, false);
  }

  /** Client 29/11 · «اتفضت»: the rent Manar marked herself is over */
  @Delete(":id/rented")
  @Requires("inventory", "edit")
  @Part("inventory", "btnMarkClosed")
  markFree(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.inventory.markFree(me, id);
  }

  /** Client 29/11 · change «مؤجرة لحد» / the alarm day of a rented Rent unit (Manar) */
  @Put(":id/rent-dates")
  @Requires("inventory", "edit")
  @Part("inventory", "btnMarkClosed")
  setRentDates(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(RentDatesInput)) body: RentDatesInput) {
    return this.inventory.setRentDates(me, id, body);
  }

  /** 2.34 · «عدّل اللينك» / «ضيف لينك» in the unit's drawer (the people who edit units, like the demo's button) */
  @Post(":id/location")
  @HttpCode(200)
  @Requires("inventory", "edit")
  @Part("inventory", "btnComplete") // «استكمال الناقص والموقع»
  setLocation(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(UnitLocationInput)) body: UnitLocationInput) {
    return this.inventory.setLocation(me, id, body.location);
  }

  /** 4.13 · marketing's «Website Ads» Yes / No on a unit (the Marketing Manager's role only, checked by the service too) */
  @Post(":id/website-ad")
  @HttpCode(200)
  @Requires("marketing", "edit")
  websiteAd(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(WebsiteAdInput)) body: WebsiteAdInput) {
    return this.inventory.setWebsiteAd(me, id, body.posted);
  }

  @Delete(":id")
  @HttpCode(204)
  @Requires("inventory", "delete")
  @Part("inventory", "btnArchive")
  archive(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.inventory.archive(me, id);
  }
}

/**
 * Client 14/12 · Manar's outside agents for the unit's «Agent»: whoever sees units reads the list; adding, renaming and
 * removing are hers («inventory: approve», the Inventory Manager's).
 */
@Controller("inventory/agents")
export class InventoryAgentsController {
  constructor(private readonly inventory: InventoryService) {}

  @Get()
  @Requires("inventory", "view")
  list() {
    return this.inventory.outsideAgents();
  }

  /** Client 14/12 · the agents that count as «Company» on a deal's Seller side: seen by whoever sees units, saved by Manar. */
  @Get("company")
  @Requires("inventory", "view")
  company() {
    return this.inventory.companyAgents();
  }

  @Put("company")
  @Requires("inventory", "approve")
  saveCompany(@Me() me: CurrentUser, @Body(new ZodPipe(CompanyAgentsInput)) body: CompanyAgentsInput) {
    return this.inventory.saveCompanyAgents(me, body);
  }

  @Post()
  @Requires("inventory", "approve")
  add(@Me() me: CurrentUser, @Body(new ZodPipe(InventoryAgentInput)) body: InventoryAgentInput) {
    return this.inventory.saveOutsideAgent(me, null, body);
  }

  @Put(":id")
  @Requires("inventory", "approve")
  rename(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(InventoryAgentInput)) body: InventoryAgentInput) {
    return this.inventory.saveOutsideAgent(me, id, body);
  }

  @Delete(":id")
  @Requires("inventory", "approve")
  remove(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.inventory.removeOutsideAgent(me, id);
  }
}
