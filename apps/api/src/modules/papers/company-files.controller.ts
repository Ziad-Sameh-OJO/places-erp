import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from "@nestjs/common";
import { CompanyFileAudienceInput, CompanyFileInput } from "@places/contracts";
import { ZodPipe } from "../../core/http/zod.pipe";
import { SignedIn } from "../../core/authz/requires.decorator";
import { Me, type CurrentUser } from "../../core/auth/current-user.decorator";
import { CompanyFilesService } from "./company-files.service";

/**
 * HTTP only. client 14/12 «ملفات الشركة»: everyone signed in reads the files meant for them; uploading, changing who
 * sees and removing are Manar's, Rahma's and the Super Admin's — the service checks the role (403 otherwise).
 */
@Controller("company-files")
export class CompanyFilesController {
  constructor(private readonly companyFiles: CompanyFilesService) {}

  @Get()
  @SignedIn()
  list(@Me() me: CurrentUser) {
    return this.companyFiles.list(me);
  }

  @Get(":id/link")
  @SignedIn()
  link(@Me() me: CurrentUser, @Param("id") id: string, @Query("open") open?: string) {
    return this.companyFiles.link(me, id, open === "1");
  }

  @Post()
  @SignedIn()
  create(@Me() me: CurrentUser, @Body(new ZodPipe(CompanyFileInput)) body: CompanyFileInput) {
    return this.companyFiles.create(me, body);
  }

  @Put(":id")
  @HttpCode(204)
  @SignedIn()
  update(@Me() me: CurrentUser, @Param("id") id: string, @Body(new ZodPipe(CompanyFileAudienceInput)) body: CompanyFileAudienceInput) {
    return this.companyFiles.update(me, id, body);
  }

  @Delete(":id")
  @HttpCode(204)
  @SignedIn()
  remove(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.companyFiles.remove(me, id);
  }
}
