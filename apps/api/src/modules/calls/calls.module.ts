import { Module } from "@nestjs/common";
import { LeadsModule } from "../leads/leads.module";
import { InventoryModule } from "../inventory/inventory.module";
import { CallsController, ListNumbersController } from "./calls.controller";
import { CallsService } from "./calls.service";

/** Client 2/12 «الكولز»: LeadsModule for «حوّله ليد», InventoryModule for the List request a sheet answers. */
@Module({ imports: [LeadsModule, InventoryModule], controllers: [CallsController, ListNumbersController], providers: [CallsService] })
export class CallsModule {}
