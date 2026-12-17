import { existsSync } from "node:fs";
import { z } from "zod";

// locally the settings come from the repo-root .env (scripts run from apps/api); in production from the container
if (existsSync("../../.env")) process.loadEnvFile("../../.env");

/** `KEY=` left empty (as .env.example ships the optional ones) means unset, not an empty value that fails the checks. */
const unsetIfEmpty = <T extends z.ZodTypeAny>(t: T) => z.preprocess((v) => (v === "" ? undefined : v), t);

/** The app refuses to start with a missing or malformed setting — fail at boot, not at 2 a.m. */
const Env = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  SESSION_SECRET: z.string().min(32, "SESSION_SECRET must be at least 32 characters"),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(72).default(12),
  WEB_ORIGIN: z.string().url(), // also the base of links in emails (activation, password reset)
  // client 17/12: the one password every account starts on (new accounts too); each person makes his own at the first
  // sign-in. Only here, on the server, never in the code. Empty = new accounts get the activation email as before.
  DEFAULT_PASSWORD: unsetIfEmpty(z.string().min(10).regex(/[A-Za-z]/).regex(/\d/).optional()),
  // M-14 3.1: the mail server is set on the notifications page; these stay as the fallback when it isn't
  SMTP_URL: unsetIfEmpty(z.string().url().optional()),
  MAIL_FROM: z.string().default("Places ERP <notifications@places.com>"),
  // M-14 (51) push notifications: the VAPID key pair (secrets). Empty = push is off and the rest works as before.
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().default("mailto:notifications@places.com"),
  // file storage: MinIO locally (`pnpm files:local`), any S3-compatible store later. The browser talks to it directly.
  S3_ENDPOINT: z.string().url(),
  S3_BUCKET: z.string().min(3),
  S3_ACCESS_KEY: z.string().min(1),
  S3_SECRET_KEY: z.string().min(8),
  // where the browser reaches the storage when it isn't S3_ENDPOINT itself: locally «/files-store», the web's own origin
  // proxying to the storage (apps/web next.config), so the signed links work from another device on the network too
  S3_PUBLIC_URL: z.string().optional(),
});
export type Env = z.infer<typeof Env>;
export const env: Env = Env.parse(process.env);
