import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from "@nestjs/common";
import { DecideDocument, Id, IssueDocument, NewTemplate, PaperLinkQuery, PrepareDocument, RejectDocument, TemplateSettings } from "@places/contracts";
import { ZodPipe } from "../../core/http/zod.pipe";
import { Part, Requires } from "../../core/authz/requires.decorator";
import { Me, type CurrentUser } from "../../core/auth/current-user.decorator";
import { PapersService } from "./papers.service";

/**
 * «المستندات» over HTTP (client 2/12, M-09 «papers»): view = «مستنداتي», create = «طلب مستند», edit = «مطلوب مني»
 * (prepare what's assigned), approve = «مستنية موافقتي», import = «أنواع المستندات». Each type's own lists (who requests,
 * prepares, approves) are checked in the service on top. Client 16/12 (Nancy): each of those tabs is also a part of the
 * page of its own (@Part); a request's files open from any of the tabs that list it.
 */
@Controller("papers")
export class PapersController {
  constructor(private readonly papers: PapersService) {}

  @Get("templates") @Requires("papers", "create") @Part("papers", "tabRequest")
  cards(@Me() me: CurrentUser) { return this.papers.cards(me); }

  @Get("templates/manage") @Requires("papers", "import") @Part("papers", "tabTypes")
  manage() { return this.papers.manage(); }

  @Get("templates/options") @Requires("papers", "import") @Part("papers", "tabTypes")
  options() { return this.papers.options(); }

  @Post("templates") @Requires("papers", "import") @Part("papers", "tabTypes")
  create(@Me() me: CurrentUser, @Body(new ZodPipe(NewTemplate)) body: NewTemplate) { return this.papers.create(me, body); }

  @Put("templates/:id") @Requires("papers", "import") @Part("papers", "tabTypes")
  update(@Me() me: CurrentUser, @Param("id", new ZodPipe(Id)) id: string, @Body(new ZodPipe(TemplateSettings)) body: TemplateSettings) { return this.papers.update(me, id, body); }

  @Delete("templates/:id") @Requires("papers", "import") @Part("papers", "tabTypes") @HttpCode(204)
  archive(@Me() me: CurrentUser, @Param("id", new ZodPipe(Id)) id: string) { return this.papers.archive(me, id); }

  /** Nancy 14/12: the type's Word draft, for whoever may request it — no request needed. */
  @Get("templates/:id/draft") @Requires("papers", "create") @Part("papers", "tabRequest")
  draft(@Me() me: CurrentUser, @Param("id", new ZodPipe(Id)) id: string) { return this.papers.draft(me, id); }

  @Get("templates/:id/file") @Requires("papers", "import") @Part("papers", "tabTypes")
  templateFile(@Param("id", new ZodPipe(Id)) id: string) { return this.papers.templateFile(id); }

  /** The optional link's picker: my leads and clients. */
  @Get("links") @Requires("papers", "create") @Part("papers", "tabRequest")
  links(@Me() me: CurrentUser, @Query(new ZodPipe(PaperLinkQuery)) q: PaperLinkQuery) { return this.papers.links(me, q.q); }

  /** A contract's optional link: my approved deals with no contract yet. */
  @Get("deals") @Requires("papers", "create") @Part("papers", "tabRequest")
  deals(@Me() me: CurrentUser) { return this.papers.deals(me); }

  @Post() @Requires("papers", "create") @Part("papers", "tabRequest")
  issue(@Me() me: CurrentUser, @Body(new ZodPipe(IssueDocument)) body: IssueDocument) { return this.papers.issue(me, body); }

  @Get("mine") @Requires("papers", "view") @Part("papers", "tabMine")
  mine(@Me() me: CurrentUser) { return this.papers.mine(me); }

  @Get("assigned") @Requires("papers", "edit") @Part("papers", "tabToPrepare")
  assigned(@Me() me: CurrentUser) { return this.papers.assigned(me); }

  @Get("approvals") @Requires("papers", "approve") @Part("papers", "tabToApprove")
  approvals(@Me() me: CurrentUser) { return this.papers.approvals(me); }

  @Post(":id/decide") @Requires("papers", "approve") @Part("papers", "tabToApprove") @HttpCode(200)
  decide(@Me() me: CurrentUser, @Param("id", new ZodPipe(Id)) id: string, @Body(new ZodPipe(DecideDocument)) body: DecideDocument) { return this.papers.decide(me, id, body); }

  @Post(":id/prepare") @Requires("papers", "edit") @Part("papers", "tabToPrepare") @HttpCode(200)
  prepare(@Me() me: CurrentUser, @Param("id", new ZodPipe(Id)) id: string, @Body(new ZodPipe(PrepareDocument)) body: PrepareDocument) { return this.papers.prepare(me, id, body); }

  @Post(":id/reject") @Requires("papers", "edit") @Part("papers", "tabToPrepare") @HttpCode(200)
  reject(@Me() me: CurrentUser, @Param("id", new ZodPipe(Id)) id: string, @Body(new ZodPipe(RejectDocument)) body: RejectDocument) { return this.papers.reject(me, id, body); }

  @Get(":id/file") @Requires("papers", "view") @Part("papers", "tabMine", "tabRequest", "tabToPrepare", "tabToApprove")
  download(@Me() me: CurrentUser, @Param("id", new ZodPipe(Id)) id: string) { return this.papers.download(me, id); }

  @Get(":id/files/:fileId") @Requires("papers", "view") @Part("papers", "tabMine", "tabRequest", "tabToPrepare", "tabToApprove")
  attachment(@Me() me: CurrentUser, @Param("id", new ZodPipe(Id)) id: string, @Param("fileId", new ZodPipe(Id)) fileId: string) { return this.papers.attachment(me, id, fileId); }
}

/** 0.18 · «مهامي النهارده»: the requests waiting for me to prepare or approve. */
@Controller("home")
export class PapersTodayController {
  constructor(private readonly papers: PapersService) {}

  @Get("papers") @Requires("papers", "view")
  today(@Me() me: CurrentUser) { return this.papers.today(me); }
}
