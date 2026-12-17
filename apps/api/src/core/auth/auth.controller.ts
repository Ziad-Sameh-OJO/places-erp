import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Post, Put, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { Throttle } from "@nestjs/throttler";
import { z } from "zod";
import { ChangePassword, FirstPassword, Forgot, Login, Logout, Otp, SetPassword, SetPhoto } from "@places/contracts";
import { MODULES } from "@places/domain";
import { ZodPipe } from "../http/zod.pipe";
import { SignedIn } from "../authz/requires.decorator";
import { BeforeOwnPassword, Public } from "./public.decorator";
import { Me, type CurrentUser } from "./current-user.decorator";
import { AuthService } from "./auth.service";

export const SESSION_COOKIE = "places_session";
const meta = (req: Request) => ({ ip: req.ip, userAgent: req.get("user-agent") });

/** Sign-in endpoints are rate-limited harder than the rest: 10 a minute per IP (not «me», which every page load calls). */
const SIGN_IN_LIMIT = { default: { ttl: 60_000, limit: 10 } };
@Controller("auth")
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  private setCookie(res: Response, token: string) {
    res.cookie(SESSION_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/" });
  }

  @Public() @Post("login") @HttpCode(200) @Throttle(SIGN_IN_LIMIT)
  async login(@Body(new ZodPipe(Login)) b: z.infer<typeof Login>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { token, otpRequired } = await this.auth.login(b.email, b.password, meta(req));
    if (token) this.setCookie(res, token);
    return { otpRequired };
  }

  @Public() @Post("otp") @HttpCode(200) @Throttle(SIGN_IN_LIMIT)
  async otp(@Body(new ZodPipe(Otp)) b: z.infer<typeof Otp>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.setCookie(res, await this.auth.verifyOtp(b.email, b.code, meta(req)));
    return { ok: true };
  }

  /** «ابعت كود تاني» on the code screen (M-09 2.4). Public: the person has no session yet. */
  @Public() @Post("otp/resend") @HttpCode(204) @Throttle(SIGN_IN_LIMIT)
  resendOtp(@Body(new ZodPipe(Forgot)) b: z.infer<typeof Forgot>) {
    return this.auth.resendOtp(b.email);
  }

  @Public() @Post("activate") @HttpCode(204) @Throttle(SIGN_IN_LIMIT)
  activate(@Body(new ZodPipe(SetPassword)) b: z.infer<typeof SetPassword>) {
    return this.auth.setPassword(b.token, b.password, "INVITE");
  }

  @Public() @Post("forgot") @HttpCode(204) @Throttle(SIGN_IN_LIMIT)
  forgot(@Body(new ZodPipe(Forgot)) b: z.infer<typeof Forgot>) {
    return this.auth.forgot(b.email);
  }

  @Public() @Post("reset") @HttpCode(204) @Throttle(SIGN_IN_LIMIT)
  reset(@Body(new ZodPipe(SetPassword)) b: z.infer<typeof SetPassword>) {
    return this.auth.setPassword(b.token, b.password, "RESET");
  }

  /** Who is signed in and what they may do: the web app hides what isn't allowed (the API still checks every call). */
  @SignedIn() @BeforeOwnPassword() @Get("me")
  async me(@Me() me: CurrentUser) {
    // client 17/12: on the default password the screens show only «make your password»
    if (await this.auth.onDefaultPassword(me.id)) return { id: me.id, name: me.name, email: me.email, ownPasswordFirst: true };
    const permissions = Object.fromEntries(MODULES.map((m) => [m, [...me.grants.actions(m)]] as const).filter(([, a]) => a.length));
    // client 16/12: each page's open parts (tabs, sections, buttons): the screens show those only
    const parts = Object.fromEntries(MODULES.map((m) => [m, me.parts.openIn(m)] as const).filter(([, p]) => p.length));
    // …and what a rule closed whatever the action (the Dashboard cards a Team Leader sees without their page)
    const shut = Object.fromEntries(MODULES.map((m) => [m, me.parts.shutIn(m)] as const).filter(([, p]) => p.length));
    return { id: me.id, employeeId: me.employeeId, name: me.name, email: me.email, emailNotifications: me.emailNotifications, roles: me.roles, roleLabels: me.roleLabels, scope: me.grants.scope, permissions, parts, shut, fields: me.fieldRules, ownerData: me.ownerData,
      profile: await this.auth.profile(me.id) };
  }

  /** Client 17/12: the first sign-in on the company's default password: he makes his own before anything else. */
  @SignedIn() @BeforeOwnPassword() @Post("password/first") @HttpCode(204) @Throttle(SIGN_IN_LIMIT)
  firstPassword(@Me() me: CurrentUser, @Body(new ZodPipe(FirstPassword)) b: FirstPassword, @Req() req: Request) {
    return this.auth.firstPassword(me.id, b.next, req.cookies?.[SESSION_COOKIE]);
  }

  @SignedIn() @Post("password") @HttpCode(204) @Throttle(SIGN_IN_LIMIT)
  changePassword(@Me() me: CurrentUser, @Body(new ZodPipe(ChangePassword)) b: z.infer<typeof ChangePassword>, @Req() req: Request) {
    return this.auth.changePassword(me.id, b.current, b.next, req.cookies?.[SESSION_COOKIE], meta(req));
  }

  /** client 14/12: my own photo, set from «حسابي» (an image I just uploaded through /files) or removed. */
  @SignedIn() @Put("photo") @HttpCode(204)
  setPhoto(@Me() me: CurrentUser, @Body(new ZodPipe(SetPhoto)) b: SetPhoto) {
    return this.auth.setPhoto(me, b.fileId);
  }

  @SignedIn() @Delete("photo") @HttpCode(204)
  removePhoto(@Me() me: CurrentUser) {
    return this.auth.removePhoto(me.id);
  }

  /** The photo itself; the page asks with ?v=<photoId>, so a new photo is a new address and the old one may be cached. */
  @SignedIn() @Get("photo/:userId")
  async photo(@Param("userId") userId: string, @Res() res: Response) {
    const p = await this.auth.photo(userId);
    if (!p) throw new NotFoundException("مفيش صورة");
    res.setHeader("Cache-Control", "private, max-age=86400");
    res.type(p.mime).send(p.body);
  }

  @SignedIn() @BeforeOwnPassword() @Post("logout") @HttpCode(204)
  async logout(@Me() me: CurrentUser, @Body(new ZodPipe(Logout)) b: Logout, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.cookies?.[SESSION_COOKIE], me.id, b.endpoint);
    res.clearCookie(SESSION_COOKIE, { path: "/" });
  }
}
