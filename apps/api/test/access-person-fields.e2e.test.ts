/**
 * Client 14/12 · «الصلاحيات» for one person: a column hidden / read only / opened for them only, over their roles';
 * the others in the role keep the role's. Who changes buttons for a person changes their columns; nobody else.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "@places/db";
import type { PersonFieldsView } from "@places/contracts";
import { call, session } from "./helpers.ts";

const ANAS = "anasharirah@places-egy.com", OTHER = "mohamed.mohsen@places-egy.com";
let admin: string, anas: string, other: string, anasId: string;

before(async () => {
  [admin, anas, other] = await Promise.all(["ahmed.eslam@places-egy.com", ANAS, OTHER].map((e) => session(e)));
  anasId = (await prisma.user.findUniqueOrThrow({ where: { email: ANAS }, select: { id: true } })).id;
});

after(async () => {
  await prisma.fieldOverride.deleteMany({ where: { userId: anasId } });
  await prisma.$disconnect();
});

const meFields = async (cookie: string) => ((await call("/auth/me", { cookie })).body as { fields: Record<string, Record<string, string>> }).fields;

test("client 14/12 · a column hidden for one salesperson only; null brings back the role's", async () => {
  const put = await call(`/access/users/${anasId}/fields`, { method: "PUT", cookie: admin, body: { module: "inventory", rules: { space: "hide", floor: "read" } } });
  assert.equal(put.status, 200);
  const v = put.body as PersonFieldsView;
  assert.deepEqual([v.own.inventory?.space, v.effective.inventory?.space, v.effective.inventory?.floor, v.editable], ["hide", "hide", "read", true]);
  // his session reads it at once; another salesperson in the same role doesn't
  assert.equal((await meFields(await session(ANAS))).inventory?.space, "hide");
  assert.equal((await meFields(other)).inventory?.space, undefined);
  // the unit's identity can't be hidden, for a person either
  assert.equal((await call(`/access/users/${anasId}/fields`, { method: "PUT", cookie: admin, body: { module: "inventory", rules: { code: "hide" } } })).status, 400);
  const back = (await call(`/access/users/${anasId}/fields`, { method: "PUT", cookie: admin, body: { module: "inventory", rules: { space: null, floor: null } } })).body as PersonFieldsView;
  assert.deepEqual(back.own.inventory ?? {}, {});
  assert.ok(await prisma.auditLog.findFirst({ where: { entity: "FieldOverride", entityId: anasId } }));
});

test("client 14/12 · a salesperson can't change anyone's columns", async () => {
  assert.equal((await call(`/access/users/${anasId}/fields`, { method: "PUT", cookie: anas, body: { module: "inventory", rules: { space: "show" } } })).status, 403);
});
