/**
 * Phase 0 end-to-end: real API + real database (pnpm db:local · pnpm db:seed · pnpm --filter @places/api start).
 * Run: pnpm --filter @places/api test:e2e
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { hash } from "@node-rs/argon2";
import { prisma } from "@places/db";
import { API, PW, call, lastMail, login, mark } from "./helpers.ts";

test("behind the web app's /api proxy the client's IP is used (rate limit, audit), not the proxy's (13.3)", async () => {
  const ip = `198.51.100.${1 + Math.floor(Math.random() * 254)}`;
  const res = await fetch(`${API}/auth/login`, {
    method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify({ email: "mohamed.mohsen@places-egy.com", password: PW }),
  });
  assert.equal(res.status, 200);
  const s = await prisma.session.findFirst({ where: { ip, createdAt: { gte: new Date(Date.now() - 60_000) } } });
  assert.ok(s, "the session keeps the forwarded IP");
  await prisma.session.delete({ where: { id: s.id } });
});

test("closed by default: no session → 401", async () => {
  assert.equal((await call("/leads")).status, 401);
  assert.equal((await call("/auth/me")).status, 401);
});

test("wrong password and unknown email get the same answer", async () => {
  const a = await login("mohamed.mohsen@places-egy.com", "wrong-password-1");
  const b = await login("nobody@places.com", "wrong-password-1");
  assert.equal(a.status, 401);
  assert.deepEqual(a.body, b.body);
});

test("a salesperson signs in without OTP and sees only their own scope", async () => {
  const s = await login("mohamed.mohsen@places-egy.com");
  assert.equal(s.status, 200);
  assert.equal(s.body.otpRequired, false);
  const me = await call("/auth/me", { cookie: s.cookie! });
  assert.equal(me.body.name, "Mohamed Mohsen");
  assert.equal(me.body.scope, "own");
  assert.deepEqual(me.body.permissions.leads, ["view", "create", "edit"]);
  assert.equal(me.body.permissions.finance, undefined);
  assert.equal((await call("/leads", { cookie: s.cookie! })).status, 200);
});

test("HR has no leads permission → 403; a Team Leader works on the team scope", async () => {
  const hr = await login("hr.manager@places-egy.com");
  assert.equal((await call("/leads", { cookie: hr.cookie! })).status, 403);
  const tl = await login("mahmoud.ali@places-egy.com");
  assert.equal((await call("/auth/me", { cookie: tl.cookie! })).body.scope, "team");
});

// client 14/12 (migration abdallah_sleem_team_leader_only): Abdallah is a Team Leader only, like the other three
test("Abdallah Sleem is a Team Leader: his team's scope and the Team Leader's rights", async () => {
  const s = await login("abdallah.sleem@places-egy.com");
  const me = (await call("/auth/me", { cookie: s.cookie! })).body;
  assert.equal(me.scope, "team");
  assert.deepEqual(me.roles, ["tl"]);
  assert.ok(me.permissions.hr.includes("approve")); // from Team Leader
});

test("logout ends the session at once", async () => {
  const s = await login("mohamed.eid@places-egy.com");
  assert.equal((await call("/auth/logout", { method: "POST", cookie: s.cookie! })).status, 204);
  assert.equal((await call("/auth/me", { cookie: s.cookie! })).status, 401);
});

/** Client 29/11 «يقفل ربع ساعه و بعدين يتفتح»: locked for 15 minutes, the status stays ACTIVE. */
async function lockedFor15(id: string) {
  const u = await prisma.user.findUniqueOrThrow({ where: { id } });
  assert.equal(u.status, "ACTIVE");
  const left = (u.lockedUntil?.getTime() ?? 0) - Date.now();
  assert.ok(left > 14 * 60_000 && left <= 15 * 60_000, "locked for a quarter of an hour");
}

test("5 wrong passwords lock the account for 15 minutes, then it opens by itself (client 29/11)", async () => {
  const email = `lock-test-${Date.now()}@places.test`;
  mark(email); // the Super Admin's «دخول غريب» alert names it
  const u = await prisma.user.create({ data: { email, status: "ACTIVE", passwordHash: await hash(PW) } });
  try {
    for (let i = 0; i < 5; i++) assert.equal((await login(email, "wrong-password-1")).status, 401);
    await lockedFor15(u.id);
    const right = await login(email);
    assert.equal(right.status, 401);
    assert.match(right.body.error, /مقفول ربع ساعة/);
    // a wrong password doesn't learn that the account is locked
    assert.deepEqual((await login(email, "wrong-password-1")).body, (await login("nobody@places.com", "wrong-password-1")).body);
    // the quarter of an hour is over: the right password opens a session again
    await prisma.user.update({ where: { id: u.id }, data: { lockedUntil: new Date(Date.now() - 1000) } });
    assert.equal((await login(email)).status, 200);
  } finally {
    await prisma.session.deleteMany({ where: { userId: u.id } });
    await prisma.auditLog.deleteMany({ where: { entityId: u.id } });
    await prisma.user.delete({ where: { id: u.id } });
    await prisma.$disconnect();
  }
});

test("wrong passwords sent at once all count: the 5th locks, once (M-09 2.4)", async () => {
  const email = `lock-burst-${Date.now()}@places.test`;
  mark(email);
  const u = await prisma.user.create({ data: { email, status: "ACTIVE", passwordHash: await hash(PW) } });
  const burst = async (n: number) => (await Promise.all(Array.from({ length: n }, () => login(email, "wrong-password-1")))).map((r) => r.status);
  try {
    assert.deepEqual(await burst(4), [401, 401, 401, 401]);
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).failedLogins, 4); // none lost
    assert.equal((await login(email)).status, 200); // 4 leave it open; the session starts the count again
    assert.deepEqual(await burst(5), [401, 401, 401, 401, 401]);
    await lockedFor15(u.id);
    assert.match((await login(email)).body.error, /مقفول ربع ساعة/);
    assert.equal(await prisma.auditLog.count({ where: { entityId: u.id, action: "locked" } }), 1);
  } finally {
    await prisma.session.deleteMany({ where: { userId: u.id } });
    await prisma.auditLog.deleteMany({ where: { entityId: u.id } });
    await prisma.user.delete({ where: { id: u.id } });
  }
});

test("M-09 2.4 · past the last working day the emailed code opens nothing; the day back, the same code works", async () => {
  const email = `otp-ended-${Date.now()}@places.test`;
  mark(email);
  const u = await prisma.user.create({ data: { email, status: "ACTIVE", otpRequired: true, passwordHash: await hash(PW) } });
  try {
    const since = Date.now();
    assert.equal((await login(email)).body.otpRequired, true);
    const code = lastMail(email, since).text.match(/\d{6}/)![0];
    // his last working day ended after the password step (HR set it, or midnight passed)
    await prisma.user.update({ where: { id: u.id }, data: { endDate: new Date(Date.now() - 3 * 86_400_000) } });
    const late = await call("/auth/otp", { method: "POST", body: { email, code } });
    assert.deepEqual([late.status, late.cookie], [401, undefined]);
    await prisma.user.update({ where: { id: u.id }, data: { endDate: null } });
    const ok = await call("/auth/otp", { method: "POST", body: { email, code } });
    assert.equal(ok.status, 200);
    assert.equal((await call("/auth/me", { cookie: ok.cookie })).status, 200);
  } finally {
    await prisma.session.deleteMany({ where: { userId: u.id } });
    await prisma.authToken.deleteMany({ where: { userId: u.id } });
    await prisma.auditLog.deleteMany({ where: { entityId: u.id } });
    await prisma.user.delete({ where: { id: u.id } });
  }
});

test("5 wrong OTP codes lock the account: a known password can't guess its way past the code (M-09 2.4)", async () => {
  const email = `otp-lock-${Date.now()}@places.test`;
  mark(email);
  const u = await prisma.user.create({ data: { email, status: "ACTIVE", otpRequired: true, passwordHash: await hash(PW) } });
  try {
    assert.equal((await login(email)).body.otpRequired, true);
    for (let i = 0; i < 5; i++) assert.equal((await call("/auth/otp", { method: "POST", body: { email, code: String(100000 + i) } })).status, 401);
    await lockedFor15(u.id);
    assert.equal((await login(email)).status, 401);
    assert.match((await call("/auth/otp", { method: "POST", body: { email, code: "123456" } })).body.error, /مقفول ربع ساعة/);
  } finally {
    await prisma.auditLog.deleteMany({ where: { entityId: u.id } });
    await prisma.user.delete({ where: { id: u.id } });
  }
});

test("5 wrong current passwords on «غيّر الباسورد» lock the account and end its sessions (M-09 2.4)", async () => {
  const email = `pw-lock-${Date.now()}@places.test`;
  mark(email);
  const u = await prisma.user.create({ data: { email, status: "ACTIVE", passwordHash: await hash(PW) } });
  try {
    const cookie = (await login(email)).cookie;
    for (let i = 0; i < 4; i++) assert.equal((await call("/auth/password", { method: "POST", cookie, body: { current: "wrong-password-1", next: "New-password-123" } })).status, 400);
    assert.equal((await call("/auth/me", { cookie })).status, 200, "4 wrong ones still leave the account open");
    assert.equal((await call("/auth/password", { method: "POST", cookie, body: { current: "wrong-password-1", next: "New-password-123" } })).status, 400);
    await lockedFor15(u.id);
    assert.equal((await call("/auth/me", { cookie })).status, 401);
  } finally {
    await prisma.auditLog.deleteMany({ where: { entityId: u.id } });
    await prisma.session.deleteMany({ where: { userId: u.id } });
    await prisma.user.delete({ where: { id: u.id } });
  }
});
