import { Module } from "@nestjs/common";
import { KpisModule } from "../kpis/kpis.module";
import { SettingsModule } from "../settings/settings.module";
import { ClientsModule } from "../clients/clients.module";
import { InventoryAgentsController, InventoryController } from "./inventory.controller";
import { InventoryService } from "./inventory.service";
import { InventoryRepository } from "./inventory.repository";
import { UnitsService } from "./units.service";
import { UnitLocksController } from "./unit-locks.controller";
import { UnitAgreementController, UnitLayoutsController, UnitPhotosController } from "./unit-photos.controller";
import { UnitLayoutsService } from "./unit-layouts.service";
import { UnitPhotosService } from "./unit-photos.service";
import { PdfRowsController, UnitDocumentsController, UnitListsController } from "./unit-documents.controller";
import { UnitDocumentsService } from "./unit-documents.service";
import { TeamTasksController } from "./team-tasks.controller";
import { TeamTasksService } from "./team-tasks.service";
import { DailyReportController } from "./daily-report.controller";
import { DailyReportService } from "./daily-report.service";
import { AreaTabsController } from "./area-tabs.controller";
import { AreaTabsService } from "./area-tabs.service";
import { RentedTabsController } from "./rented-tabs.controller";
import { RentedTabsService } from "./rented-tabs.service";
import { NotActiveController } from "./not-active.controller";
import { NotActiveService } from "./not-active.service";
import { NotActiveRepository } from "./not-active.repository";
import { InventoryTodayController } from "./today.controller";
import { ListRequestsController } from "./list-requests.controller";
import { ListRequestsService } from "./list-requests.service";
import { OwnerDataController } from "./owner-data.controller";
import { OwnerDataService } from "./owner-data.service";
import { TicketsModule } from "../tickets/tickets.module";

/** M-03 · مخزون الوحدات: the units (2.1–2.7), Not Active sheets (2.14), closing them after a Done Deal (2.9). PDF and the team's work come with their tasks. */
@Module({
  imports: [SettingsModule, ClientsModule, TicketsModule, KpisModule], // 4.15 a team task counted in the KPIs · the areas list (M-13) · the owner's file (M-10 2.1, 2.11) · a List request's ticket (2.32)
  controllers: [AreaTabsController, RentedTabsController, UnitLocksController, UnitPhotosController, UnitLayoutsController, UnitAgreementController, UnitDocumentsController, UnitListsController, PdfRowsController, TeamTasksController, DailyReportController, InventoryController, InventoryAgentsController, NotActiveController, InventoryTodayController, ListRequestsController, OwnerDataController],
  providers: [InventoryService, UnitsService, UnitPhotosService, UnitLayoutsService, UnitDocumentsService, TeamTasksService, DailyReportService, AreaTabsService, RentedTabsService, InventoryRepository, NotActiveService, NotActiveRepository, ListRequestsService, OwnerDataService],
  // UnitsService.lock / release: the deals (5.5) and contracts (6.4) · UnitPhotosService: the Retouch task's folder (4.12)
  exports: [InventoryService, UnitsService, UnitPhotosService, UnitDocumentsService, ListRequestsService, NotActiveService], // UnitDocumentsService: a lead's List of options (14.9)
})
export class InventoryModule {}
