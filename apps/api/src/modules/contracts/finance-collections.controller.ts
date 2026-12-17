import { Controller, Get, Param, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import { ContractMonth, Id } from "@places/contracts";
import { DocumentsService, sendPdf } from "../../core/documents/documents.service";
import { ZodPipe } from "../../core/http/zod.pipe";
import { Part, Requires } from "../../core/authz/requires.decorator";
import { Me, type CurrentUser } from "../../core/auth/current-user.decorator";
import { ContractsService } from "./contracts.service";

/**
 * Client 17/12: «العقود والتحصيل» was taken off (14/12), and «التحصيلات» comes back on its own, straight under
 * «المالية»: the same report (M-11 6.1) and receipts (6.7), behind finance's permission and its own tab.
 */
@Controller("finance/collections")
export class FinanceCollectionsController {
  constructor(private readonly contracts: ContractsService, private readonly pdf: DocumentsService) {}

  @Get()
  @Requires("finance", "view")
  @Part("finance", "tabCollections")
  collections(@Me() me: CurrentUser, @Query(new ZodPipe(ContractMonth)) q: ContractMonth) {
    return this.contracts.collections(me, q.month);
  }

  @Get("receipts/:id")
  @Requires("finance", "view")
  @Part("finance", "tabCollections")
  async receipt(@Me() me: CurrentUser, @Param("id", new ZodPipe(Id)) id: string, @Res() res: Response) {
    const { name, html } = await this.contracts.receipt(me, id);
    sendPdf(res, name, await this.pdf.pdf(html));
  }
}
