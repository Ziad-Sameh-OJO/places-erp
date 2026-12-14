import { Module } from "@nestjs/common";
import { KpisModule } from "../kpis/kpis.module";
import { InventoryModule } from "../inventory/inventory.module";
import { FinanceModule } from "../finance/finance.module";
import { LeadsModule } from "../leads/leads.module";
import { MarketingModule } from "../marketing/marketing.module";
import { ContractsModule } from "../contracts/contracts.module";
import { SettingsModule } from "../settings/settings.module";
import { ProcurementModule } from "../procurement/procurement.module";
import { HrModule } from "../hr/hr.module";
import { SheetsModule } from "../sheets/sheets.module";
import { TicketsModule } from "../tickets/tickets.module";
import { DealsModule } from "../deals/deals.module";
import { PapersModule } from "../papers/papers.module";
import { AuthzModule } from "../../core/authz/authz.module";
import { TeamTodayService } from "./team-today.service";
import { DashboardController } from "./dashboard.controller";
import { DashboardService } from "./dashboard.service";
import { DashboardRepository } from "./dashboard.repository";

/**
 * 14.1–14.3 · Dashboard (management meeting, 15 Nov; client 29/11): read only. The targets and the Threshold (KPIs), the
 * units missing data (inventory), the money (finance), the SLA clock (leads), the installments (contracts), the ads typed
 * by marketing and the Near to Close days (settings), the purchases
 * (procurement), the penalties (HR) and the Seats m² (sheets) come from their modules' services; the plain counts from its repository.
 */
@Module({
  imports: [KpisModule, InventoryModule, FinanceModule, LeadsModule, MarketingModule, ContractsModule, SettingsModule, ProcurementModule, HrModule, SheetsModule, TicketsModule, DealsModule, PapersModule, AuthzModule],
  controllers: [DashboardController],
  providers: [DashboardService, DashboardRepository, TeamTodayService],
})
export class DashboardModule {}
