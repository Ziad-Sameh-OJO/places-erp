import { Module } from "@nestjs/common";
import { DealsModule } from "../deals/deals.module";
import { InventoryModule } from "../inventory/inventory.module";
import { KpisModule } from "../kpis/kpis.module";
import { SettingsModule } from "../settings/settings.module";
import { AdCountsController } from "./ad-counts.controller";
import { AdCountsService } from "./ad-counts.service";
import { CampaignsController } from "./campaigns.controller";
import { CampaignsRepository } from "./campaigns.repository";
import { CampaignsService } from "./campaigns.service";
import { CompetitorsController } from "./competitors.controller";
import { CompetitorsService } from "./competitors.service";
import { BroadcastsController } from "./broadcasts.controller";
import { BroadcastsService } from "./broadcasts.service";
import { CompanyProfileController } from "./company-profile.controller";
import { CompanyProfileService } from "./company-profile.service";
import { NewUnitsController } from "./new-units.controller";
import { PostsController } from "./posts.controller";
import { PostsService } from "./posts.service";
import { TasksController } from "./tasks.controller";
import { TasksRepository } from "./tasks.repository";
import { TasksService } from "./tasks.service";
import { MarketingTodayController } from "./today.controller";

/** M-04 · التسويق والحملات: the tasks board (4.1-4.3) and the campaigns and their dashboard (4.5-4.6), the content plan (4.7). */
@Module({
  imports: [InventoryModule, SettingsModule, KpisModule, DealsModule], // Company Profile: the deals on marketing's sheet · «تقرير المنافسين الشهري» (11.10) · the task's unit · «أنواع تاسكات التسويق» and «الـ Channels» (M-13)
  controllers: [AdCountsController, TasksController, CampaignsController, PostsController, NewUnitsController, BroadcastsController, CompetitorsController, MarketingTodayController, CompanyProfileController],
  providers: [AdCountsService, TasksService, TasksRepository, CampaignsService, CampaignsRepository, PostsService, BroadcastsService, CompanyProfileService, CompetitorsService],
  exports: [TasksService, CampaignsService, AdCountsService, PostsService, BroadcastsService], // the leads by channel and «عدد الإعلانات» on the owners' dashboard
})
export class MarketingModule {}
