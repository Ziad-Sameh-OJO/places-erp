import { BadRequestException, HttpException, HttpStatus, Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { randomBytes } from "node:crypto";
import type { Prisma, PrismaClient } from "@places/db";
import { MAX_FAILED_SIGN_INS as MAX_FAILED, isLocked, lockedUntil, otpResendWait } from "@places/domain";
import { PRISMA } from "../database/database.module";
import { AuditService } from "../audit/audit.service";
import { MailService } from "../mail/mail.service";
import { NotificationsService } from "../notifications/notifications.service";
import { PushService } from "../notifications/push.service";
import { FilesService } from "../files/files.service";
import type { CurrentUser } from "./current-user.decorator";
import { env } from "../../config/env";
import { hashPassword, verifyPassword } from "./password";
import { TokensService, sha256 } from "./tokens.service";
import { accountEnded } from "@places/domain";

/** An unknown or stopped account still costs one argon2 check, so the answer's timing doesn't tell which emails exist. */
const DUMMY_HASH = hashPassword(randomBytes(16).toString("hex"));
/**
 * Client 17/12: the company's default password (DEFAULT_PASSWORD, set on the server only). An account on it signs in
 * with it, then must make its own. Hashed once: checking it costs what any sign-in costs. Unset = nobody signs in with it.
 */
const DEFAULT_HASH = env.DEFAULT_PASSWORD ? hashPassword(env.DEFAULT_PASSWORD) : null;
const storedFor = async (u: { defaultPassword: boolean; passwordHash: string | null }) => (u.defaultPassword ? (DEFAULT_HASH ? await DEFAULT_HASH : null) : u.passwordHash);

const LOCKED = "الحساب مقفول ربع ساعة · جرّب بعد كده";
const NOT_THE_DEFAULT = "اختار باسورد غير الباسورد الافتراضي";
type Meta = { ip?: string | undefined; userAgent?: string | undefined };

/**
 * Sessions are opaque random tokens in an httpOnly, Secure, SameSite=Lax cookie. Only the token's hash is stored,
 * so a database leak doesn't leak live sessions. Signing out or disabling an account deletes its sessions at once.
 */
const PHOTO_MIMES = ["image/jpeg", "image/png", "image/webp"];

@Injectable()
export class AuthService {
  constructor(
    @Inject(PRISMA) private readonly db: PrismaClient,
    private readonly audit: AuditService,
    private readonly tokens: TokensService,
    private readonly mail: MailService,
    private readonly notifications: NotificationsService,
    private readonly push: PushService,
    private readonly files: FilesService,
  ) {}

  /** Step 1. Without OTP it opens the session; with OTP it emails a 6-digit code and returns no session. */
  async login(email: string, password: string, meta: Meta): Promise<{ token: string | null; otpRequired: boolean }> {
    const user = await this.db.user.findUnique({ where: { email } });
    // same message whatever went wrong: don't reveal which emails exist
    const fail = () => new UnauthorizedException("الإيميل أو الباسورد غلط");
    const stored = user ? await storedFor(user) : null;
    if (!user || !stored || user.status === "DISABLED" || user.status === "INVITED" || ended(user.endDate)) { await verifyPassword(await DUMMY_HASH, password); throw fail(); }
    const locked = isLocked(user.lockedUntil, new Date());
    if (!(await verifyPassword(stored, password))) {
      // while locked a wrong password neither counts nor tells that the account is locked
      if (!locked) await this.failed(user, meta);
      throw fail();
    }
    if (locked) throw new UnauthorizedException(LOCKED);
    if (user.otpRequired) {
      await this.sendOtp(user.id, user.email);
      return { token: null, otpRequired: true };
    }
    return { token: await this.openSession(user.id, meta), otpRequired: false };
  }

  /**
   * A wrong password or OTP code (M-09 2.4): 5 in a row lock the account. The OTP step counts too, else a stolen
   * password allows guessing the 6-digit code forever (S: OTP). Only a session opening resets the count.
   * Client 29/11 «يقفل ربع ساعه و بعدين يتفتح»: the lock lasts 15 minutes and the count starts again after it. The
   * status stays ACTIVE, so the person keeps getting what is sent to active accounts.
   */
  private async failed(user: Pick<Prisma.UserGetPayload<object>, "id" | "email" | "failedLogins" | "status">, meta: Meta) {
    const failed = user.failedLogins + 1;
    const until = failed >= MAX_FAILED ? lockedUntil(new Date()) : null;
    // the lock and its audit row together: never a locked account without its trail
    await this.db.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: until ? { failedLogins: 0, lockedUntil: until } : { failedLogins: failed } });
      if (until) await this.audit.record({ module: "access", entity: "User", entityId: user.id, action: "locked", userId: null, ip: meta.ip, before: { status: user.status }, after: { status: "LOCKED", lockedUntil: until } }, tx);
    });
    if (until) {
      // M-09 6.1 «دخول غريب»: the only suspicious sign-in the requirements define so far is the 5-wrong-passwords lock (2.4)
      await this.notifications.notify({ event: "access.suspicious", link: "/access", text: `دخول غريب: حساب ${user.email} اتقفل ربع ساعة بعد ${MAX_FAILED} محاولات دخول غلط${meta.ip ? ` من ${meta.ip}` : ""}` });
    }
  }

  private async sendOtp(userId: string, email: string) {
    const code = await this.tokens.issue(userId, "OTP");
    // the code stays out of the subject (the send log lists subjects) and out of the log's copy of the text
    const text = (c: string) => `كود الدخول على Places ERP: ${c}\nصالح 10 دقايق. لو مش إنت اللي بتحاول تدخل، غيّر الباسورد.`;
    await this.mail.send({ to: email, subject: "كود الدخول · Places ERP", text: text(code), logText: text("••••••") });
  }

  /**
   * «ابعت كود تاني» (M-09 2.4): only while a sign-in is waiting for its code (the password step passed and the
   * code is still live), and only a minute after the last one. Unknown email and no sign-in in progress get the
   * same answer, so it doesn't reveal which emails exist. The new code replaces the old one.
   */
  async resendOtp(email: string) {
    const user = await this.db.user.findUnique({ where: { email } });
    const sentAt = user && user.status === "ACTIVE" && user.otpRequired ? await this.tokens.liveSince(user.id, "OTP") : null;
    if (!user || !sentAt) throw new BadRequestException("الكود خلص · ارجع وادخل بالباسورد تاني");
    const wait = otpResendWait(sentAt, new Date());
    if (wait > 0) throw new HttpException(`تقدر تطلب كود تاني بعد ${wait} ثانية`, HttpStatus.TOO_MANY_REQUESTS);
    await this.sendOtp(user.id, user.email);
  }

  /** Step 2 (only for people with OTP on). */
  async verifyOtp(email: string, code: string, meta: Meta) {
    const user = await this.db.user.findUnique({ where: { email } });
    // locked by the 5th wrong code: no more guesses until the quarter of an hour is over (client 29/11)
    if (user && isLocked(user.lockedUntil, new Date())) throw new UnauthorizedException(LOCKED);
    const userId = user && user.status === "ACTIVE" ? await this.tokens.consume(code, "OTP", user.id) : null;
    if (!userId) {
      if (user && user.status === "ACTIVE" && (await this.tokens.liveSince(user.id, "OTP"))) await this.failed(user, meta);
      throw new UnauthorizedException("الكود غلط أو خلص");
    }
    return this.openSession(userId, meta);
  }

  private async openSession(userId: string, meta: Meta) {
    const token = randomBytes(32).toString("base64url");
    await this.db.$transaction([
      this.db.user.update({ where: { id: userId }, data: { failedLogins: 0, lastLoginAt: new Date() } }),
      this.db.session.create({ data: { id: sha256(token), userId, expiresAt: new Date(Date.now() + env.SESSION_TTL_HOURS * 36e5), ip: meta.ip ?? null, userAgent: meta.userAgent ?? null } }),
    ]);
    await this.audit.record({ module: "access", entity: "User", entityId: userId, action: "login", userId, ip: meta.ip });
    return token;
  }

  async resolve(token: string | undefined) {
    if (!token) return null;
    const s = await this.db.session.findUnique({ where: { id: sha256(token) }, include: { user: true } });
    // a locked account's sessions stop until the lock opens (client 29/11)
    if (!s || s.expiresAt < new Date() || s.user.status !== "ACTIVE" || isLocked(s.user.lockedUntil, new Date()) || ended(s.user.endDate)) return null;
    return s.user;
  }

  /** Ends this session, and drops this device's push (12.10): the next person on a shared phone doesn't get mine. */
  async logout(token: string, userId: string, pushEndpoint?: string) {
    if (pushEndpoint) await this.push.unsubscribe(userId, pushEndpoint);
    await this.db.session.deleteMany({ where: { id: sha256(token) } });
  }

  /** Activation link (new account) and reset link (forgot / admin) both end here: set the password, sign in fresh. */
  async setPassword(token: string, password: string, kind: "INVITE" | "RESET") {
    const userId = await this.tokens.consume(token, kind);
    if (!userId) throw new BadRequestException("اللينك خلص أو اتستخدم قبل كده");
    const passwordHash = await hashPassword(password);
    await this.db.$transaction(async (tx) => {
      // a link issued before the account was stopped must not bring it back
      const { count } = await tx.user.updateMany({ where: { id: userId, status: { not: "DISABLED" } }, data: { passwordHash, status: "ACTIVE", defaultPassword: false, failedLogins: 0, lockedUntil: null, passwordChangedAt: new Date() } });
      if (!count) throw new BadRequestException("اللينك خلص أو اتستخدم قبل كده");
      await tx.session.deleteMany({ where: { userId } });
      await this.audit.record({ module: "access", entity: "User", entityId: userId, action: kind === "INVITE" ? "activated" : "password-reset", userId }, tx);
    });
  }

  /** Always answers the same, whether the email exists or not. A locked account is unlocked by its reset. */
  async forgot(email: string) {
    const user = await this.db.user.findUnique({ where: { email } });
    // past the last working day the account can't sign in, so a reset link would only be a dead end (M-09 2.4)
    if (user && user.status !== "DISABLED" && user.status !== "INVITED" && !ended(user.endDate)) await this.sendReset(user.id, user.email);
  }

  async sendReset(userId: string, email: string) {
    const t = await this.tokens.issue(userId, "RESET");
    const text = (token: string) => `علشان تعمل باسورد جديد افتح اللينك ده (صالح 30 دقيقة):\n${env.WEB_ORIGIN}/reset?token=${token}\nلو مش إنت اللي طلبت، تجاهل الإيميل.`;
    await this.mail.send({ to: email, subject: "تغيير الباسورد · Places ERP", text: text(t), logText: text("•••") });
  }

  async sendInvite(userId: string, email: string, roleLabel: string) {
    const t = await this.tokens.issue(userId, "INVITE");
    const text = (token: string) => `اتعملك حساب بدور ${roleLabel}. افتح اللينك ده واعمل الباسورد بتاعك (صالح 7 أيام):\n${env.WEB_ORIGIN}/activate?token=${token}`;
    await this.mail.send({ to: email, subject: "فعّل حسابك على Places ERP", text: text(t), logText: text("•••") });
  }

  /** 12.15 «حسابي» (demo auth.js V.profile): my mobile, department, Team Leader, last sign-in and last password change. */
  async profile(userId: string) {
    const u = await this.db.user.findUniqueOrThrow({ where: { id: userId },
      select: { phone: true, lastLoginAt: true, passwordChangedAt: true, photoId: true, employee: { select: { department: true, teamLeader: { select: { name: true } } } } } });
    return {
      phone: u.phone, department: u.employee?.department ?? null, teamLeader: u.employee?.teamLeader?.name ?? null,
      lastLoginAt: u.lastLoginAt?.toISOString() ?? null, passwordChangedAt: u.passwordChangedAt?.toISOString() ?? null,
      photoId: u.photoId,
    };
  }

  /**
   * Client 14/12: everyone sets or removes their own photo from «حسابي». The image they just uploaded is tied to their
   * account; the one before it is deleted. Audited.
   */
  async setPhoto(me: CurrentUser, fileId: string) {
    const userId = me.id;
    const f = await this.db.file.findFirst({ where: { id: fileId, uploadedById: userId, status: "READY", entity: null }, select: { mime: true } });
    if (!f || !PHOTO_MIMES.includes(f.mime)) throw new BadRequestException("ارفع صورة (JPG أو PNG أو WEBP)");
    const drop = await this.db.$transaction(async (tx) => {
      const before = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { photoId: true } });
      await this.files.attach(me, [fileId], "UserPhoto", userId, tx);
      const gone = before.photoId ? await this.files.remove(before.photoId, "UserPhoto", userId, tx).catch(() => null) : null;
      await tx.user.update({ where: { id: userId }, data: { photoId: fileId } });
      await this.audit.record({ module: "access", entity: "User", entityId: userId, action: "update", userId, before: { photoId: before.photoId }, after: { photoId: fileId } }, tx);
      return gone;
    });
    await drop?.();
  }

  async removePhoto(userId: string) {
    const drop = await this.db.$transaction(async (tx) => {
      const before = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { photoId: true } });
      if (!before.photoId) return null;
      const gone = await this.files.remove(before.photoId, "UserPhoto", userId, tx).catch(() => null);
      await tx.user.update({ where: { id: userId }, data: { photoId: null } });
      await this.audit.record({ module: "access", entity: "User", entityId: userId, action: "update", userId, before: { photoId: before.photoId }, after: { photoId: null } }, tx);
      return gone;
    });
    await drop?.();
  }

  /** The photo's bytes, for anyone signed in (a colleague's face beside their name); null = none. */
  async photo(userId: string) {
    const u = await this.db.user.findUnique({ where: { id: userId }, select: { photoId: true } });
    return u?.photoId ? this.files.bytes(u.photoId) : null;
  }

  async changePassword(userId: string, current: string, next: string, keepToken: string, meta: Meta = {}) {
    const user = await this.db.user.findUniqueOrThrow({ where: { id: userId } });
    if (isLocked(user.lockedUntil, new Date())) throw new UnauthorizedException(LOCKED);
    const stored = await storedFor(user);
    if (!stored || !(await verifyPassword(stored, current))) {
      await this.failed(user, meta); // a device left open can't guess its way to a new password (M-09 2.4)
      throw new BadRequestException("الباسورد الحالي غلط");
    }
    if (next === env.DEFAULT_PASSWORD) throw new BadRequestException(NOT_THE_DEFAULT);
    const passwordHash = await hashPassword(next);
    await this.db.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { passwordHash, defaultPassword: false, passwordChangedAt: new Date() } });
      // every other device is signed out; this one stays
      await tx.session.deleteMany({ where: { userId, id: { not: sha256(keepToken) } } });
      await this.audit.record({ module: "access", entity: "User", entityId: userId, action: "password-changed", userId }, tx);
    });
  }

  /**
   * Client 17/12: the first sign-in on the default password. He just signed in with it, so he only picks his own (the
   * company's one can't be kept). Every other device is signed out; this one goes on, now into the system.
   */
  async firstPassword(userId: string, next: string, keepToken: string) {
    const user = await this.db.user.findUniqueOrThrow({ where: { id: userId }, select: { defaultPassword: true } });
    if (!user.defaultPassword) throw new BadRequestException("الباسورد بتاعك اتعمل قبل كده");
    if (next === env.DEFAULT_PASSWORD) throw new BadRequestException(NOT_THE_DEFAULT);
    const passwordHash = await hashPassword(next);
    await this.db.$transaction(async (tx) => {
      const { count } = await tx.user.updateMany({ where: { id: userId, defaultPassword: true }, data: { passwordHash, defaultPassword: false, passwordChangedAt: new Date() } });
      if (!count) throw new BadRequestException("الباسورد بتاعك اتعمل قبل كده");
      await tx.session.deleteMany({ where: { userId, id: { not: sha256(keepToken) } } });
      await this.audit.record({ module: "access", entity: "User", entityId: userId, action: "password-set-first", userId }, tx);
    });
  }

  /** Client 17/12: still on the default password (the screens show only «make your password» then). */
  async onDefaultPassword(userId: string) {
    return (await this.db.user.findUniqueOrThrow({ where: { id: userId }, select: { defaultPassword: true } })).defaultPassword;
  }
}

/** The last working day is inclusive: the account stops when the next Cairo day starts (M-09 2.4). */
const ended = (endDate: Date | null) => accountEnded(endDate, new Date());
