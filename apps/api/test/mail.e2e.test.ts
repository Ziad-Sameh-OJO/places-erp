/**
 * 12.9 · M-14 2.3 · 2.4 · 3.3: every email lands in the send log; the worker sends the queued ones, retries a failure,
 * and after the last try marks it «الإيميل فشل» and tells the Super Admin in the system — once, however often it runs.
 * The log is the Super Admin's (integrations: edit); a salesperson gets 403.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { openSecret, prisma } from "@places/db";
import { MAIL_RETRY_MINUTES } from "@places/domain";
import { call, session } from "./helpers.ts";
import { mailOutboxTick, type OutgoingMail } from "../../worker/src/processors/mail-outbox.ts";

const stamp = Date.now();
const good = `e2e-mail-ok-${stamp}@places.test`;
const bad = `e2e-mail-bad-${stamp}@places.test`;
let admin: string, sales: string, adminIds: string[];

before(async () => {
  [admin, sales] = await Promise.all([session("ahmed.eslam@places-egy.com"), session("mohamed.mohsen@places-egy.com")]);
  adminIds = (await prisma.user.findMany({ where: { status: "ACTIVE", roles: { some: { role: { key: "admin" } } } }, select: { id: true } })).map((u) => u.id);
});

after(async () => {
  const mine = { OR: [{ to: { endsWith: `${stamp}@places.test` } }, { subject: { contains: `E2E ${stamp}` } }] };
  const notes = (await prisma.mailLog.findMany({ where: mine, select: { notificationId: true } })).map((m) => m.notificationId).filter((x): x is string => !!x);
  await prisma.mailLog.deleteMany({ where: mine });
  await prisma.notification.deleteMany({ where: { OR: [{ id: { in: notes } }, { text: { contains: `E2E ${stamp}` } }] } });
  await prisma.$disconnect();
});

test("12.14 · «ابعت إيميل تجربة»: to the one pressing it, named from the sending address, and in the send log; sales 403", async () => {
  assert.equal((await call("/notifications/mail/test", { method: "POST", cookie: sales })).status, 403);
  const since = new Date(Date.now() - 2_000);
  const r = await call("/notifications/mail/test", { method: "POST", cookie: admin });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.to, "ahmed.eslam@places-egy.com");
  assert.ok(r.body.from.includes("@"));
  const row = await prisma.mailLog.findFirst({ where: { to: "ahmed.eslam@places-egy.com", subject: "إيميل تجربة · Places ERP", createdAt: { gte: since } } });
  assert.ok(row, "the test email is in the send log");
  assert.ok(row.text.includes(r.body.from));
  const log = await call("/notifications/mail-log?pageSize=100", { cookie: admin });
  assert.ok(log.body.items.some((m: { id: string }) => m.id === row.id));
  await prisma.mailLog.deleteMany({ where: { id: row.id } });
});

test("the send log is the Super Admin's: sales 403; an email the API sends shows as «اتبعت»", async () => {
  assert.equal((await call("/notifications/mail-log", { cookie: sales })).status, 403);
  const since = new Date(Date.now() - 2_000);
  assert.equal((await call("/auth/forgot", { method: "POST", body: { email: "mohamed.mohsen@places-egy.com" } })).status, 204);
  const log = await call("/notifications/mail-log?status=sent&pageSize=100", { cookie: admin });
  assert.equal(log.status, 200);
  const row = log.body.items.find((m: { to: string }) => m.to === "mohamed.mohsen@places-egy.com");
  assert.ok(row, "the reset email is in the log");
  assert.equal(row.status, "sent");
  assert.equal((await call("/notifications/mail-log?status=nonsense", { cookie: admin })).status, 400);
  // a real person's reset link: not left behind (the token still works for 30 minutes)
  await prisma.authToken.deleteMany({ where: { kind: "RESET", user: { email: "mohamed.mohsen@places-egy.com" }, createdAt: { gte: since } } });
  await prisma.mailLog.deleteMany({ where: { to: "mohamed.mohsen@places-egy.com", subject: { startsWith: "تغيير الباسورد" }, createdAt: { gte: since } } });
});

test("«اتقرا»: a sent email whose in-app copy was opened (M-14 3.1 · 3.3)", async () => {
  const salesId = (await prisma.user.findUniqueOrThrow({ where: { email: "mohamed.mohsen@places-egy.com" } })).id;
  const n = await prisma.notification.create({ data: { userId: salesId, text: `E2E ${stamp} إشعار` } });
  const m = await prisma.mailLog.create({ data: { to: "mohamed.mohsen@places-egy.com", subject: `E2E ${stamp} موضوع`, text: "x", status: "sent", sentAt: new Date(), notificationId: n.id } });
  const statusOf = async (s: string) => (await call(`/notifications/mail-log?status=${s}&pageSize=100`, { cookie: admin })).body.items.some((r: { id: string }) => r.id === m.id);
  assert.equal(await statusOf("sent"), true);
  // the salesperson opens it from the bell
  assert.equal((await call(`/notifications/${n.id}/read`, { method: "POST", cookie: await session("mohamed.mohsen@places-egy.com") })).status, 204);
  assert.equal(await statusOf("read"), true);
  assert.equal(await statusOf("sent"), false);
  const row = (await call("/notifications/mail-log?status=read&pageSize=100", { cookie: admin })).body.items.find((r: { id: string }) => r.id === m.id);
  assert.equal(row.status, "read");
  assert.ok(row.readAt);
});

test("the worker sends the queue; a failing address is retried, then «الإيميل فشل» and the Super Admin is told once (12.9)", async () => {
  // the good one carries a file the way MailService queues it (the quarterly PDF, 11.7)
  await prisma.mailLog.createMany({ data: [
    { to: good, subject: `E2E ${stamp} ok`, text: "hello", attachments: [{ filename: "ورقة.pdf", base64: Buffer.from("%PDF-1.4 e2e").toString("base64") }] },
    { to: bad, subject: `E2E ${stamp} bad`, text: "hello" },
  ] });
  const sent: string[] = [];
  const files: string[] = [];
  const send = async (m: OutgoingMail) => {
    if (m.to === bad) throw new Error("550 mailbox unavailable");
    if (m.to !== good) return; // the queue also holds what other files' tests queue meanwhile
    sent.push(m.to);
    files.push(...(m.attachments ?? []).map((a) => `${a.filename}:${a.content.toString()}`));
  };
  const t0 = new Date(Date.now() + 2_000);
  const at = (min: number) => new Date(t0.getTime() + min * 60_000);
  const row = (to: string) => prisma.mailLog.findFirstOrThrow({ where: { to } });

  await mailOutboxTick(send, t0);
  await mailOutboxTick(send, t0); // the same minute again: nothing twice
  assert.deepEqual(sent, [good]);
  assert.deepEqual(files, ["ورقة.pdf:%PDF-1.4 e2e"]);
  const g = await row(good);
  assert.equal(g.status, "sent");
  assert.equal(g.attachments, null); // the file isn't kept once sent
  let b = await row(bad);
  assert.equal(b.status, "queued");
  assert.equal(b.attempts, 1);
  assert.match(b.error ?? "", /550/);

  await mailOutboxTick(send, at(MAIL_RETRY_MINUTES)); // 2nd try
  await mailOutboxTick(send, at(2 * MAIL_RETRY_MINUTES)); // 3rd and last
  await mailOutboxTick(send, at(3 * MAIL_RETRY_MINUTES)); // nothing left to do
  b = await row(bad);
  assert.equal(b.status, "failed");
  assert.equal(b.attempts, 3);
  assert.deepEqual(sent, [good]);

  const alarms = await prisma.notification.findMany({ where: { text: { contains: `E2E ${stamp} bad` } } });
  assert.deepEqual(alarms.map((a) => a.userId).sort(), [...adminIds].sort());
  assert.match(alarms[0]!.text, /إيميل مارجعش/);
  assert.equal(alarms[0]!.important, true);
  const failed = (await call("/notifications/mail-log?status=failed&pageSize=100", { cookie: admin })).body.items.find((r: { to: string }) => r.to === bad);
  assert.equal(failed.status, "failed");
  assert.match(failed.error, /550/);
});

test("S2 · a mail with a secret: the worker sends the real text, the log keeps only the masked copy", async () => {
  const to = `e2e-mail-secret-${stamp}@places.test`;
  await prisma.mailLog.create({ data: { to, subject: `E2E ${stamp} secret`, text: "افتح /activate?token=•••", secretText: "افتح /activate?token=real-one" } });
  const sent: string[] = [];
  await mailOutboxTick(async (m) => { if (m.to === to) sent.push(m.text); }, new Date(Date.now() + 2_000));
  assert.deepEqual(sent, ["افتح /activate?token=real-one"]);
  const row = await prisma.mailLog.findFirstOrThrow({ where: { to } });
  assert.deepEqual([row.status, row.text, row.secretText], ["sent", "افتح /activate?token=•••", null]);
});

test("M-14 3.1 · «إيميل الإرسال»: the Super Admin saves the server; the App Password is sealed, never returned, not in the audit; the test mail tells a failure at once", async () => {
  const keys = ["mailServer", "notificationsFrom"];
  const saved = await prisma.setting.findMany({ where: { key: { in: keys } } });
  const pass = `e2e-app-pass-${stamp}`;
  try {
    assert.equal((await call("/notifications/mail/server", { cookie: sales })).status, 403);
    assert.equal((await call("/notifications/mail/server", { method: "PUT", cookie: sales, body: {} })).status, 403);
    await prisma.setting.deleteMany({ where: { key: "mailServer" } });
    // a nothing-reachable server: port 1 on this machine refuses at once
    const body = { host: "127.0.0.1", port: 1, secure: false, user: `e2e-${stamp}@places.test`, password: "", fromName: `E2E ${stamp}`, from: `e2e-from-${stamp}@places.test` };
    assert.equal((await call("/notifications/mail/server", { method: "PUT", cookie: admin, body })).status, 400, "the first save needs the App Password");
    const r = await call("/notifications/mail/server", { method: "PUT", cookie: admin, body: { ...body, password: pass } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.source, r.body.hasPassword, r.body.from, "password" in r.body], ["page", true, body.from, false]);
    const row = await prisma.setting.findUniqueOrThrow({ where: { key: "mailServer" } });
    const stored = (row.value as { password: string }).password;
    assert.ok(!JSON.stringify(row.value).includes(pass), "sealed, not stored as typed");
    assert.equal(openSecret(stored, process.env.SESSION_SECRET!), pass);
    // saving again without a password keeps the saved one
    assert.equal((await call("/notifications/mail/server", { method: "PUT", cookie: admin, body: { ...body, port: 2 } })).status, 200);
    assert.equal(((await prisma.setting.findUniqueOrThrow({ where: { key: "mailServer" } })).value as { password: string }).password, stored);
    const trail = await prisma.auditLog.findMany({ where: { entity: "Setting", entityId: "mailServer", at: { gte: new Date(stamp) } } });
    assert.equal(trail.length, 2);
    assert.ok(trail.every((a) => { const s = JSON.stringify([a.before, a.after]); return !s.includes(pass) && !s.includes(stored); }), "no password in the audit");
    const test = await call("/notifications/mail/test", { method: "POST", cookie: admin });
    assert.equal(test.status, 400, JSON.stringify(test.body));
    const failed = await prisma.mailLog.findFirst({ where: { to: "ahmed.eslam@places-egy.com", subject: "إيميل تجربة · Places ERP", status: "failed", createdAt: { gte: new Date(stamp) } } });
    assert.ok(failed?.error, "the failure is in the send log with its reason");
  } finally {
    await prisma.setting.deleteMany({ where: { key: { in: keys } } });
    for (const s of saved) await prisma.setting.create({ data: { key: s.key, value: s.value as never } });
    await prisma.mailLog.deleteMany({ where: { to: "ahmed.eslam@places-egy.com", subject: "إيميل تجربة · Places ERP", createdAt: { gte: new Date(stamp) } } });
    await prisma.auditLog.deleteMany({ where: { entity: "Setting", entityId: "mailServer", at: { gte: new Date(stamp) } } });
  }
});
