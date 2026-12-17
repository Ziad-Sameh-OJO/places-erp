/**
 * Client 14/12: everyone adds, changes or removes their own photo from «حسابي»; it's served to anyone signed in, and the
 * one it replaces is deleted. Mohamed Mohsen (sales) is the account; his photo is taken off again at the end.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import { API, call, session } from "./helpers.ts";

const up = await fetch(process.env.S3_ENDPOINT ?? "http://localhost:9000").then(() => true, () => false);
const skip = !up && !process.env.CI ? "file storage isn't running (pnpm files:local or pnpm infra:up)" : false;
const START = new Date();
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
let me: string, other: string, myId: string;

const upload = async (cookie: string, name = "me.png", mime = "image/png", body: Buffer = PNG) => {
  const u = await call("/files/uploads", { method: "POST", cookie, body: { name, mime, size: body.length } });
  assert.equal(u.status, 201, JSON.stringify(u.body));
  await fetch(u.body.url, { method: "PUT", headers: u.body.headers, body });
  await call(`/files/${u.body.id}/complete`, { method: "POST", cookie });
  return u.body.id as string;
};

before(async () => {
  [me, other] = await Promise.all(["mohamed.mohsen@places-egy.com", "nancy.eslam@places-egy.com"].map((e) => session(e)));
  myId = (await prisma.user.findUniqueOrThrow({ where: { email: "mohamed.mohsen@places-egy.com" } })).id;
});
after(async () => {
  if (myId) {
    await call("/auth/photo", { method: "DELETE", cookie: me });
    await prisma.auditLog.deleteMany({ where: { entity: "User", entityId: myId, action: "update", at: { gte: START } } });
  }
  await prisma.$disconnect();
});

test("«حسابي»: my photo — set, seen by a colleague, changed (the old one deleted), removed", { skip }, async () => {
  assert.equal((await call("/auth/photo", { method: "PUT", body: { fileId: "x" } })).status, 401);
  const first = await upload(me);
  assert.equal((await call("/auth/photo", { method: "PUT", cookie: me, body: { fileId: first } })).status, 204);
  assert.equal((await call("/auth/me", { cookie: me })).body.profile.photoId, first);
  const img = await fetch(`${API}/auth/photo/${myId}?v=${first}`, { headers: { cookie: other } });
  assert.equal(img.status, 200);
  assert.equal(img.headers.get("content-type"), "image/png");
  assert.equal(Buffer.from(await img.arrayBuffer()).length, PNG.length);
  // someone else's upload can't become my photo
  const hers = await upload(other);
  assert.equal((await call("/auth/photo", { method: "PUT", cookie: me, body: { fileId: hers } })).status, 400);
  await prisma.file.deleteMany({ where: { id: hers } });
  const second = await upload(me);
  assert.equal((await call("/auth/photo", { method: "PUT", cookie: me, body: { fileId: second } })).status, 204);
  assert.equal(await prisma.file.count({ where: { id: first } }), 0, "the photo it replaced is gone");
  assert.equal((await call("/auth/photo", { method: "DELETE", cookie: me })).status, 204);
  assert.equal((await call("/auth/me", { cookie: me })).body.profile.photoId, null);
  assert.equal(await prisma.file.count({ where: { id: second } }), 0);
  assert.equal((await fetch(`${API}/auth/photo/${myId}`, { headers: { cookie: other } })).status, 404);
  assert.equal(await prisma.auditLog.count({ where: { entity: "User", entityId: myId, action: "update", at: { gte: START } } }), 3); // set · changed · removed
});

test("a PDF isn't a photo", { skip }, async () => {
  const pdf = Buffer.from("%PDF-1.4\n%%EOF\n");
  const id = await upload(me, "cv.pdf", "application/pdf", pdf);
  assert.equal((await call("/auth/photo", { method: "PUT", cookie: me, body: { fileId: id } })).status, 400);
  await prisma.file.deleteMany({ where: { id } });
});
