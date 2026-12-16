import type { ModuleKey } from "../permissions.ts";
import type { ModuleParts } from "./define.ts";
import { access } from "./access.ts";
import { calls } from "./calls.ts";
import { clients } from "./clients.ts";
import { deals } from "./deals.ts";
import { finance } from "./finance.ts";
import { home } from "./home.ts";
import { hr } from "./hr.ts";
import { integrations } from "./integrations.ts";
import { inventory } from "./inventory.ts";
import { kpis } from "./kpis.ts";
import { leads } from "./leads.ts";
import { marketing } from "./marketing.ts";
import { master } from "./master.ts";
import { notactive } from "./notactive.ts";
import { owners } from "./owners.ts";
import { papers } from "./papers.ts";
import { procurement } from "./procurement.ts";
import { reports } from "./reports.ts";
import { settings } from "./settings.ts";
import { sheets_accounts, sheets_folders, sheets_profile } from "./sheets.ts";
import { tasks } from "./tasks.ts";
import { tickets } from "./tickets.ts";

/** One file per page so each page's parts grow on their own. «Contracts & collection» is cancelled (client 14/12): none. */
export const MODULE_PARTS: Partial<Record<ModuleKey, ModuleParts>> = {
  home, leads, calls, settings, deals, clients, owners, papers, inventory, notactive, tasks, marketing, hr, tickets, finance,
  procurement, reports, kpis, access, master, integrations, sheets_accounts, sheets_folders, sheets_profile,
};
