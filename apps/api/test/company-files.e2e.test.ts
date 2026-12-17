/**
 * client 14/12 «ملفات الشركة»: Rahma uploads a file and chooses who sees it; the salespeople it names read it and open
 * it, a Team Leader it doesn't name doesn't even see it; she widens it to him; a salesperson can't upload; removed, it's
 * gone for everyone. Every change is in the Audit Log.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { call, session } from "./helpers.ts";

const START = new Date(), T = `E2E company file ${START.getTime()}`;
let rahma: string, sales: string, tl: string, tlId: string, fileId: string, id: string;

before(async () => {
  [rahma, sales, tl] = await Promise.all(["rahma.hassan@places-egy.com", "mohamed.mohsen@places-egy.com", "abdelrhman.younes@places-egy.com"].map((e) => session(e)));
  const r = await prisma.user.findUniqueOrThrow({ where: { email: "rahma.hassan@places-egy.com" } });
  tlId = (await prisma.user.findUniqueOrThrow({ where: { email: "abdelrhman.younes@places-egy.com" } })).id;
  // a finished upload of hers, not tied to anything yet (the upload itself is covered by the files tests)
  fileId = (await prisma.file.create({ data: { key: `e2e/${START.getTime()}.pdf`, name: "Company Profile.pdf", mime: "application/pdf", size: 1000, status: "READY", uploadedById: r.id } })).id;
});

after(async () => {
  await prisma.companyFile.deleteMany({ where: { title: { startsWith: T } } });
  await prisma.file.deleteMany({ where: { id: fileId } });
  await prisma.auditLog.deleteMany({ where: { entity: "CompanyFile", at: { gte: START } } });
  await prisma.notification.deleteMany({ where: { text: { contains: T } } });
  await prisma.$disconnect();
});

const titles = async (cookie: string) => ((await call("/company-files", { cookie })).body.items as { id: string; title: string }[]).map((f) => f.title);

test("client 14/12: a salesperson can't upload a company file", async () => {
  const r = await call("/company-files", { method: "POST", cookie: sales, body: { title: `${T} x`, fileId, everyone: true } });
  assert.equal(r.status, 403);
});

test("client 14/12: Rahma uploads it for the salespeople; a TL doesn't see it until she adds him; removed, it's gone", async () => {
  assert.equal((await call("/company-files", { method: "POST", cookie: rahma, body: { title: T, fileId } })).status, 400); // nobody chosen
  const r = await call("/company-files", { method: "POST", cookie: rahma, body: { title: T, fileId, roles: ["sales"] } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  id = r.body.id;
  assert.ok(await prisma.auditLog.findFirst({ where: { entity: "CompanyFile", entityId: id, action: "create" } }));
  assert.equal((await prisma.file.findUniqueOrThrow({ where: { id: fileId } })).entity, "CompanyFile");
  assert.ok(await prisma.notification.findFirst({ where: { text: { contains: T } } }));

  assert.ok((await titles(sales)).includes(T));
  assert.equal((await call(`/company-files/${id}/link?open=1`, { cookie: sales })).status, 200);
  assert.ok(!(await titles(tl)).includes(T));
  assert.equal((await call(`/company-files/${id}/link`, { cookie: tl })).status, 404);
  assert.equal((await call("/company-files", { cookie: sales })).body.manage, null);
  assert.ok((await call("/company-files", { cookie: rahma })).body.manage.roles.length > 0);

  assert.equal((await call(`/company-files/${id}`, { method: "PUT", cookie: rahma, body: { title: T, roles: ["sales"], userIds: [tlId] } })).status, 204);
  assert.ok((await titles(tl)).includes(T));
  assert.equal((await call(`/company-files/${id}`, { method: "DELETE", cookie: sales })).status, 403);
  assert.equal((await call(`/company-files/${id}`, { method: "DELETE", cookie: rahma })).status, 204);
  assert.ok(!(await titles(sales)).includes(T));
  assert.equal(await prisma.auditLog.count({ where: { entity: "CompanyFile", entityId: id } }), 3);
});
