import { Body, Controller, Get, Param, Put, Query } from "@nestjs/common";
import { AhmedQuery, MyDashLayout } from "@places/contracts";
import { ZodPipe } from "../../core/http/zod.pipe";
import { Requires, SignedIn } from "../../core/authz/requires.decorator";
import { Me, type CurrentUser } from "../../core/auth/current-user.decorator";
import { DashboardService } from "./dashboard.service";

/**
 * 14.1–14.3 · HTTP only. The owners' dashboard and a person's performance are the reports' («التقارير والتارجت»: the
 * whole company's targets); a person's own layout and his role's dashboard are his own (@SignedIn).
 */
@Controller("dashboard")
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get("layout")
  @SignedIn()
  layout(@Me() me: CurrentUser) {
    return this.dashboard.layout(me);
  }

  /** client 2/12 «رتّب الداشبورد»: his own cards' order, size and hidden ones on the owners' page. */
  @Get("my-layout")
  @SignedIn()
  myLayout(@Me() me: CurrentUser) {
    return this.dashboard.myCards(me);
  }

  @Put("my-layout")
  @SignedIn()
  setMyLayout(@Me() me: CurrentUser, @Body(new ZodPipe(MyDashLayout)) b: MyDashLayout) {
    return this.dashboard.setMyCards(me, b);
  }

  /** The owners' one page (Ahmed Islam's and Safwat's): `?period=today|week|month|quarter|year|range` (+ `month=`, `year=&quarter=`, `year=`, `from=&to=`). */
  @Get("ahmed")
  @Requires("reports", "view")
  ahmed(@Me() me: CurrentUser, @Query(new ZodPipe(AhmedQuery)) q: AhmedQuery) {
    return this.dashboard.ahmed(me, q);
  }

  /** client 2/12 «Nancy Dashboard»: what the Office Manager's page adds to the owners' one (the same period parameters). */
  @Get("office")
  @Requires("reports", "view")
  office(@Me() me: CurrentUser, @Query(new ZodPipe(AhmedQuery)) q: AhmedQuery) {
    return this.dashboard.office(me, q);
  }

  /**
   * client 2/12 «داشبورد التيم ليدر»: his own team's page (the same period parameters). Personal: the service lets in
   * only whoever has this dashboard (a TL by default, or picked for him on «المستخدمين») and scopes it to his team.
   */
  @Get("tl")
  @SignedIn()
  tl(@Me() me: CurrentUser, @Query(new ZodPipe(AhmedQuery)) q: AhmedQuery) {
    return this.dashboard.tl(me, q);
  }

  @Get("mine")
  @SignedIn()
  mine(@Me() me: CurrentUser) {
    return this.dashboard.mine(me);
  }

  @Get("people/:employeeId")
  @Requires("reports", "view")
  person(@Me() me: CurrentUser, @Param("employeeId") employeeId: string) {
    return this.dashboard.person(me, employeeId);
  }
}
