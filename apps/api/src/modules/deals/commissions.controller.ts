import { Body, Controller, Get, Param, Post, Res } from "@nestjs/common";
import type { Response } from "express";
import { PayCommission } from "@places/contracts";
import { ZodPipe } from "../../core/http/zod.pipe";
import { DocumentsService, sendPdf } from "../../core/documents/documents.service";
import { Part, Requires } from "../../core/authz/requires.decorator";
import { Me, type CurrentUser } from "../../core/auth/current-user.decorator";
import { CommissionsService } from "./commissions.service";
import { blankHidden, notYours } from "../finance/hidden-fields";

/** M-09: under finance, so a hidden finance «المبلغ» blanks the money here too (with what's due, which the finance catalog can't cover). */
const money = (me: CurrentUser) => { const h = me.fields.hidden("finance"); return h.has("amount") ? new Set([...h, "due"]) : h; };


/** HTTP only (9.15): the accountant's «كشف عمولة» and «صرف عمولة سيلز», under finance like the demo. */
@Controller("finance/commissions")
export class CommissionsController {
  constructor(private readonly commissions: CommissionsService, private readonly docs: DocumentsService) {}

  @Post("payouts")
  @Requires("finance", "create")
  @Part("finance", "btnPayroll") // client 16/12 (Nancy)
  async pay(@Me() me: CurrentUser, @Body(new ZodPipe(PayCommission)) body: PayCommission) {
    if (me.fields.fixed("finance").has("amount")) throw notYours("المبلغ");
    return blankHidden(await this.commissions.pay(me, body), money(me));
  }

  @Get()
  @Requires("finance", "view")
  async people(@Me() me: CurrentUser) {
    return blankHidden(await this.commissions.people(), money(me));
  }

  /** client 2/12: a «صرف عمولة» voucher with the deal / TL months it paid on, and its PDF with them. */
  @Get("vouchers/:moveId")
  @Requires("finance", "view")
  async voucher(@Me() me: CurrentUser, @Param("moveId") moveId: string) {
    return blankHidden(await this.commissions.voucher(moveId), money(me));
  }

  @Get("vouchers/:moveId/pdf")
  @Requires("finance", "view")
  async voucherPdf(@Me() me: CurrentUser, @Param("moveId") moveId: string, @Res() res: Response) {
    const { name, html } = await this.commissions.voucherPdf(moveId, money(me));
    sendPdf(res, name, await this.docs.pdf(html));
  }

  @Get(":employeeId")
  @Requires("finance", "view")
  @Part("finance", "tabPayroll") // the list and the vouchers stay open: the home page and every voucher read them
  async statement(@Me() me: CurrentUser, @Param("employeeId") employeeId: string) {
    return blankHidden(await this.commissions.statement(employeeId), money(me));
  }
}
