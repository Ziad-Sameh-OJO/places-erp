import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Sse, type MessageEvent } from "@nestjs/common";
import type { Observable } from "rxjs";
import { z } from "zod";
import { MailLogQuery, MailServerInput, Page, Preferences, PushEndpointInput, PushSubscriptionInput, RuleInput } from "@places/contracts";
import { ZodPipe } from "../http/zod.pipe";
import { Part, Requires, SignedIn } from "../authz/requires.decorator";
import { Me, type CurrentUser } from "../auth/current-user.decorator";
import { NotificationsService } from "./notifications.service";
import { PushService } from "./push.service";
import { NotificationStreamService } from "./notification-stream.service";

// M-14 5.3: the bell's filters: unread only, and one type (an event key)
// query text: «unread=false» means false (z.coerce.boolean() makes any non-empty text true)
const MineQuery = Page.extend({ unread: z.enum(["true", "false"]).optional().transform((v) => v === "true"), event: z.string().trim().min(1).max(60).optional() });

@Controller("notifications")
export class NotificationsController {
  constructor(private readonly n: NotificationsService, private readonly push: PushService, private readonly stream: NotificationStreamService) {}

  @SignedIn() @Get()
  mine(@Me() me: CurrentUser, @Query(new ZodPipe(MineQuery)) q: z.infer<typeof MineQuery>) {
    return this.n.mine(me.id, q);
  }

  /** client 14/12 · what people asked me for (tasks, designs, documents…): the home page's own box, apart from the bell */
  @SignedIn() @Get("asked")
  asked(@Me() me: CurrentUser) {
    return this.n.asked(me.id, new Date());
  }

  /** 12.11 · M-14 5.1: my new notifications as they're written (Server-Sent Events), so the bell needs no refresh. */
  @SignedIn() @Sse("stream")
  live(@Me() me: CurrentUser): Observable<MessageEvent> {
    return this.stream.forUser(me.id);
  }

  /** Opening the bell (M-14 2.1 · 2.3): the ordinary ones are read; an important one stays until it's opened or «اقرا الكل». */
  @SignedIn() @Post("seen") @HttpCode(204)
  seen(@Me() me: CurrentUser) {
    return this.n.read(me.id, "all", { keepImportant: true });
  }

  @SignedIn() @Post(":id/read") @HttpCode(204)
  read(@Me() me: CurrentUser, @Param("id") id: string) {
    return this.n.read(me.id, id);
  }

  @SignedIn() @Put("preferences") @HttpCode(204)
  preferences(@Me() me: CurrentUser, @Body(new ZodPipe(Preferences)) b: z.infer<typeof Preferences>) {
    return this.n.setPreferences(me.id, b.emailNotifications);
  }

  /** M-14 (51) push, from «حسابي»: the server's public key (null = push is off), then this device on / off. */
  @SignedIn() @Get("push/key")
  pushKey() {
    return { publicKey: this.push.publicKey() };
  }

  @SignedIn() @Post("push/subscriptions") @HttpCode(204)
  subscribe(@Me() me: CurrentUser, @Body(new ZodPipe(PushSubscriptionInput)) b: PushSubscriptionInput) {
    return this.push.subscribe(me.id, b);
  }

  @SignedIn() @Delete("push/subscriptions") @HttpCode(204)
  unsubscribe(@Me() me: CurrentUser, @Body(new ZodPipe(PushEndpointInput)) b: z.infer<typeof PushEndpointInput>) {
    return this.push.unsubscribe(me.id, b.endpoint);
  }

  /** «ابعت إشعار تجربة»: to my own devices only. */
  @SignedIn() @Post("push/test") @HttpCode(200)
  async pushTest(@Me() me: CurrentUser) {
    return { devices: await this.push.devices(me.id), sent: await this.push.send([me.id], { title: "إشعار تجربة", body: "الإشعارات شغالة على الجهاز ده", link: "/profile" }) };
  }

  /**
   * 12.14 «ابعت إيميل تجربة»: to my own address only, from the integrations page (whoever opens it). Client 16/12
   * (Nancy): the page's sections are parts; the button sits in the sender's card and in the mail server's.
   */
  @Requires("integrations", "view") @Part("integrations", "secSender", "secServer") @Post("mail/test") @HttpCode(200)
  mailTest(@Me() me: CurrentUser) {
    return this.n.sendTestMail(me);
  }

  /** M-14 3.1 «إيميل الإرسال»: the mail server (never its password), for whoever sets the rules; saving is the Super Admin's. */
  @Requires("integrations", "edit") @Part("integrations", "secServer") @Get("mail/server")
  mailServer() {
    return this.n.mailServer();
  }

  @Requires("integrations", "edit") @Part("integrations", "secServer") @Put("mail/server")
  setMailServer(@Me() me: CurrentUser, @Body(new ZodPipe(MailServerInput)) body: MailServerInput) {
    return this.n.setMailServer(me, body);
  }

  /** The send log is the Super Admin's (M-14 2.3 · 6.1: «تقرير بالإيميلات اللي فشلت»): whoever sets the rules. */
  @Requires("integrations", "edit") @Part("integrations", "secLog") @Get("mail-log")
  mailLog(@Query(new ZodPipe(MailLogQuery)) q: MailLogQuery) {
    return this.n.mailLog(q);
  }

  @Requires("integrations", "view") @Part("integrations", "secRules") @Get("rules")
  rules() {
    return this.n.rules();
  }

  @Requires("integrations", "edit") @Part("integrations", "btnRules") @Put("rules/:event")
  setRule(@Me() me: CurrentUser, @Param("event") event: string, @Body(new ZodPipe(RuleInput)) b: z.infer<typeof RuleInput>) {
    return this.n.setRule(me, event, b.channels);
  }
}
