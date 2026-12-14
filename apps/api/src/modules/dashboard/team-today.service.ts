import { Injectable } from "@nestjs/common";
import type { LeadTodayItem, TodayLine } from "@places/contracts";
import { GrantsService } from "../../core/authz/grants.service";
import type { CurrentUser } from "../../core/auth/current-user.decorator";
import { TasksService } from "../marketing/tasks.service";
import { PostsService } from "../marketing/posts.service";
import { BroadcastsService } from "../marketing/broadcasts.service";
import { TicketsService } from "../tickets/tickets.service";
import { DealsService } from "../deals/deals.service";
import { ContractsService } from "../contracts/contracts.service";
import { PurchasesService } from "../procurement/purchases.service";
import { HrTodayService } from "../hr/today.service";
import { PapersService } from "../papers/papers.service";
import { LeadsTodayService } from "../leads/today.service";
import { LeadDuplicatesService } from "../leads/duplicates.service";

/** What waits on one person now: the lines of their own «مهامي النهارده», and Operations' duplicate decisions. */
export interface PersonWaiting { today: TodayLine[]; leads: LeadTodayItem[]; duplicates: number }

/**
 * client 14/12 (Nancy) · «Team tasks»: each person's box shows what waits on them — approvals and tasks — the same
 * lines their own home page («مهامي النهارده») gets from each module, with that person's grants, roles and lead rules
 * (a request waiting on a role lands on whoever holds it). Read only: nothing is decided here.
 */
@Injectable()
export class TeamTodayService {
  constructor(
    private readonly grants: GrantsService,
    private readonly tasks: TasksService,
    private readonly posts: PostsService,
    private readonly broadcasts: BroadcastsService,
    private readonly tickets: TicketsService,
    private readonly deals: DealsService,
    private readonly contracts: ContractsService,
    private readonly purchases: PurchasesService,
    private readonly hr: HrTodayService,
    private readonly papers: PapersService,
    private readonly leads: LeadsTodayService,
    private readonly duplicates: LeadDuplicatesService,
  ) {}

  async of(userId: string): Promise<PersonWaiting> {
    const me = await this.grants.currentUser(userId);
    const can = (m: Parameters<CurrentUser["grants"]["can"]>[0], a: Parameters<CurrentUser["grants"]["can"]>[1] = "view") => me.grants.can(m, a);
    // one module failing for one person (a grant the service checks on its own) leaves the rest of the box
    const part = <T>(on: boolean, f: () => Promise<T[]>): Promise<T[]> => (on ? f().catch(() => []) : Promise.resolve([]));
    // the same grants their home page asks each /home/<module> with
    const [lines, leads, duplicates] = await Promise.all([
      Promise.all([
        part(can("tasks"), () => this.tasks.today(me)),
        part(can("tickets"), () => this.tickets.today(me)),
        part(can("deals") || can("inventory", "approve"), () => this.deals.today(me)),
        part(can("contracts"), () => this.contracts.today(me)),
        part(can("procurement"), () => this.purchases.today(me)),
        part(can("hr"), () => this.hr.lines(me)),
        part(can("marketing") && can("marketing", "edit"), () => this.posts.today()),
        part(can("marketing") && can("marketing", "approve"), () => this.broadcasts.waiting()),
        part(can("papers") && (can("papers", "edit") || can("papers", "approve")), () => this.papers.today(me)),
      ]).then((x) => x.flat()),
      part(can("leads"), () => this.leads.items(me)),
      part(can("leads", "approve"), () => this.duplicates.pending(me)),
    ]);
    return { today: lines, leads, duplicates: duplicates.length };
  }
}
