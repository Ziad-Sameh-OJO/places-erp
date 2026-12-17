import { Body, Controller, Get, HttpCode, Param, Post, Query } from "@nestjs/common";
import { AssignTicket, CreateTicket, SlaReportQuery, TicketFilters, TicketReply, TransferTicket, type TicketView } from "@places/contracts";
import { ZodPipe } from "../../core/http/zod.pipe";
import { Part, Requires } from "../../core/authz/requires.decorator";
import { needPart } from "../../core/authz/parts";
import { Me, type CurrentUser } from "../../core/auth/current-user.decorator";
import { TicketsService } from "./tickets.service";

/** Client 16/12 (Nancy): each tab of «التذاكر» is a part of its own; the list's `view` is the tab asked for. */
const TAB_PART: Record<TicketView, string> = { mine: "tabMine", forMe: "tabForMe", assigned: "tabDept", late: "tabLate", open: "tabAll", closed: "tabClosed", all: "tabAll" };

/** HTTP only: validate input, check the permission, call the service. Who may act on which ticket is the service's. */
@Controller("tickets")
export class TicketsController {
  constructor(private readonly tickets: TicketsService) {}

  @Get()
  @Requires("tickets", "view")
  list(@Me() me: CurrentUser, @Query(new ZodPipe(TicketFilters)) f: TicketFilters) {
    needPart(me, "tickets", TAB_PART[f.view]); // only the tickets page reads this list, one tab at a time
    return this.tickets.list(me, f);
  }

  // before ":id", so these aren't read as a ticket id
  @Get("summary")
  @Requires("tickets", "view")
  @Part("tickets", "secTiles") // the page's number tiles only
  summary(@Me() me: CurrentUser) {
    return this.tickets.summary(me);
  }

  @Get("options")
  @Requires("tickets", "view")
  options() {
    return this.tickets.options();
  }

  /** M-06 6.1 · response speed per department: a report (KPI of the COO and the Office Manager). */
  @Get("report")
  @Requires("reports", "view")
  @Part("tickets", "secResponse") // rides on «reports: view», as the endpoint does; read only by the tickets page
  report(@Query(new ZodPipe(SlaReportQuery)) q: SlaReportQuery) {
    return this.tickets.report(q);
  }

  @Get(":id")
  @Requires("tickets", "view")
  get(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.tickets.get(me, id);
  }

  @Post()
  @Requires("tickets", "create")
  @Part("tickets", "btnNew")
  create(@Me() me: CurrentUser, @Body(new ZodPipe(CreateTicket)) body: CreateTicket) {
    return this.tickets.create(me, body);
  }

  @Post(":id/replies")
  @HttpCode(200)
  @Requires("tickets", "edit")
  @Part("tickets", "btnHandle") // «الرد والتحويل والقفل»: reply, transfer, assign, take, close
  reply(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(TicketReply)) body: TicketReply) {
    return this.tickets.reply(me, id, body);
  }

  @Post(":id/transfer")
  @HttpCode(200)
  @Requires("tickets", "edit")
  @Part("tickets", "btnHandle") // «الرد والتحويل والقفل»: reply, transfer, assign, take, close
  transfer(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(TransferTicket)) body: TransferTicket) {
    return this.tickets.transfer(me, id, body);
  }

  /** 15 Nov: transfer to people, or add people. */
  @Post(":id/assign")
  @HttpCode(200)
  @Requires("tickets", "edit")
  @Part("tickets", "btnHandle") // «الرد والتحويل والقفل»: reply, transfer, assign, take, close
  assign(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(AssignTicket)) body: AssignTicket) {
    return this.tickets.assign(me, id, body);
  }

  /** «خدها»: take the department's ticket. */
  @Post(":id/take")
  @HttpCode(200)
  @Requires("tickets", "edit")
  @Part("tickets", "btnHandle") // «الرد والتحويل والقفل»: reply, transfer, assign, take, close
  take(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.tickets.take(me, id);
  }

  @Post(":id/close")
  @HttpCode(200)
  @Requires("tickets", "edit")
  @Part("tickets", "btnHandle") // «الرد والتحويل والقفل»: reply, transfer, assign, take, close
  close(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.tickets.close(me, id);
  }

  /** Client 17/12 «باك ستيج»: Resolved → In Progress before it's closed. */
  @Post(":id/reopen")
  @HttpCode(200)
  @Requires("tickets", "edit")
  @Part("tickets", "btnHandle") // «الرد والتحويل والقفل»
  reopen(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.tickets.reopen(me, id);
  }
}
