import { Module } from "@nestjs/common";
import { HrController } from "./hr.controller";
import { HrRepository } from "./hr.repository";
import { HrService } from "./hr.service";
import { AttendanceService } from "./attendance.service";
import { LeavesService } from "./leaves.service";
import { PeopleCareService } from "./people-care.service";
import { ExcusesService } from "./excuses.service";
import { TicketsModule } from "../tickets/tickets.module";
import { KpisModule } from "../kpis/kpis.module";
import { HrTodayController } from "./today.controller";
import { HrTodayService } from "./today.service";
import { SettingsModule } from "../settings/settings.module";
import { FunDaysController } from "./fun-days.controller";
import { FunDaysService } from "./fun-days.service";
import { FunDaysRepository } from "./fun-days.repository";
import { WarningsController } from "./warnings.controller";
import { WarningsService } from "./warnings.service";
import { ImprovementService } from "./improvement.service";
import { InsuranceController } from "./insurance.controller";
import { InsuranceService } from "./insurance.service";
import { CareerController } from "./career.controller";
import { CareerService } from "./career.service";
import { EmployeeFileController } from "./employee-file.controller";
import { EmployeeFileService } from "./employee-file.service";

/**
 * M-05 · الموارد البشرية. 7.1: the employee file; HrService is exported for payroll (9.14) and attendance (7.2);
 * AttendanceService for the approved deductions payroll reads (7.9); LeavesService for who's on leave in lead routing (1.15).
 */
@Module({ imports: [TicketsModule, KpisModule, SettingsModule], controllers: [HrController, HrTodayController, EmployeeFileController, CareerController, InsuranceController, WarningsController, FunDaysController], providers: [HrService, HrRepository, AttendanceService, LeavesService, PeopleCareService, ExcusesService, HrTodayService, EmployeeFileService, CareerService, InsuranceService, WarningsService, ImprovementService, FunDaysService, FunDaysRepository], exports: [HrService, AttendanceService, LeavesService, ExcusesService, InsuranceService, PeopleCareService, HrTodayService] })
export class HrModule {}
