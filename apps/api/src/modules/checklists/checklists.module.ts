import { Module } from "@nestjs/common";
import { ChecklistsController } from "./checklists.controller";
import { ChecklistsService } from "./checklists.service";

/** Client 2/12 · each person's own checklists on «مهامي النهارده». */
@Module({ controllers: [ChecklistsController], providers: [ChecklistsService] })
export class ChecklistsModule {}
