import { Module } from "@nestjs/common";
import { LeadsModule } from "../leads/leads.module";
import { ClientsModule } from "../clients/clients.module";
import { ContractsModule } from "../contracts/contracts.module";
import { PapersController, PapersTodayController } from "./papers.controller";
import { PapersRepository } from "./papers.repository";
import { PapersService } from "./papers.service";
import { CompanyFilesController } from "./company-files.controller";
import { CompanyFilesRepository } from "./company-files.repository";
import { CompanyFilesService } from "./company-files.service";

/**
 * «المستندات» (client 25 Nov · 2/12): the document types and every request made from them. The optional link is
 * checked through the leads' and clients' own services; a contract type becomes the contract through ContractsService.
 */
@Module({
  imports: [LeadsModule, ClientsModule, ContractsModule],
  controllers: [PapersController, PapersTodayController, CompanyFilesController], // + «ملفات الشركة» (client 14/12)
  providers: [PapersService, PapersRepository, CompanyFilesService, CompanyFilesRepository],
  exports: [PapersService], // the dashboard's «Team tasks»: what waits on each person (client 14/12)
})
export class PapersModule {}
