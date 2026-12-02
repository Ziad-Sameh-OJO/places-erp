import { Module } from "@nestjs/common";
import { SheetsController } from "./sheets.controller";
import { SheetsRepository } from "./sheets.repository";
import { SheetsService } from "./sheets.service";

/** «Seats» (client 29/11): the accounts schedule, the folders and the Company Profile. */
@Module({ controllers: [SheetsController], providers: [SheetsService, SheetsRepository], exports: [SheetsService] })
export class SheetsModule {}
