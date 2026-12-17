import { KpisTodayController } from "./today.controller";
import { Module } from "@nestjs/common";
import { KpisController } from "./kpis.controller";
import { KpisRepository } from "./kpis.repository";
import { KpisService } from "./kpis.service";
import { ReportsController } from "./reports.controller";
import { ReportsRepository } from "./reports.repository";
import { ReportsService } from "./reports.service";
import { TargetsService } from "./targets.service";
import { PeopleAnalysisService } from "./people-analysis.service";
import { PeopleAnalysisRepository } from "./people-analysis.repository";
import { HistoryController } from "./history.controller";
import { HistoryRepository } from "./history.repository";
import { HistoryService } from "./history.service";

/**
 * M-12 · KPI cards: my card, my team, the whole company, the item source editor, a new quarter, the KPI watcher (11.1–11.4 · 11.11 · 11.14);
 * the scheduled reports and the daily report (11.10 · 11.12), the monthly targets and ranking (11.8).
 * KpisService is exported for HR: the KPI amounts payroll reads (11.6) and the scores the ideal employee needs (7.11);
 * ReportsService for marketing: the «تقرير المنافسين الشهري» card on its dashboard (4.11);
 * TargetsService for deals: the TL's commission that becomes due with each collection (5.8) and Achievements (5.10).
 */
@Module({ controllers: [KpisController, ReportsController, KpisTodayController, HistoryController], providers: [KpisService, KpisRepository, ReportsService, ReportsRepository, TargetsService, HistoryService, HistoryRepository, PeopleAnalysisService, PeopleAnalysisRepository], exports: [KpisService, TargetsService, ReportsService] })
export class KpisModule {}
