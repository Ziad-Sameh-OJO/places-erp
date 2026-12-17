/**
 * «المستندات» against the real API, database and file storage. Nancy 14/12: the Office Manager uploads a Word file
 * (the draft, kept as it is) and writes the questions herself — the system no longer makes questions from the file;
 * whoever may request the type downloads the draft with no request; a request's answers reach whoever prepares it.
 * Only sales see it; «لازم موافقة» waits for the Office Manager. Nobody else may set templates up.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { prisma } from "@places/db";
import type { PaperRow, TemplateCard, TemplateView } from "@places/contracts";
import { call, mark, session } from "./helpers.ts";

const S3 = process.env.S3_ENDPOINT ?? "http://localhost:9000";
const up = await fetch(S3, { method: "HEAD" }).then(() => true, () => false);
const skip = !up && !process.env.CI ? "file storage isn't running (pnpm files:local or pnpm infra:up)" : false;

const stamp = String(Date.now());
const NAME = `E2E مطالبة ${stamp}`;
mark(NAME);
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
let office: string, sales: string, hr: string, officeUser: string, salesUser: string, templateId: string;
const docIds: string[] = [];

// a Word file as Word writes it: the blank split over runs, an ellipsis that is only punctuation, a {{name}}
const run = (t: string) => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`;
const p = (...r: string[]) => `<w:p>${r.join("")}</w:p>`;
async function wordFile(): Promise<Buffer> {
  const z = new JSZip();
  z.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
  z.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  z.file("word/_rels/document.xml.rels", `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`);
  z.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>`
    + p(run("مطالبة مالية")) + p(run("السادة / ……"), run("……")) + p(run("تحية طيبة و بعد ...")) + p(run("المبلغ ( "), run("……"), run(" ) جنيه")) + p(run("العميل: {{اسم العميل}}"))
    + `</w:body></w:document>`);
  return z.generateAsync({ type: "nodebuffer" });
}
async function upload(cookie: string, body: Buffer, purpose?: string) {
  const t = await call("/files/uploads", { method: "POST", cookie, body: { name: `${NAME}.docx`, mime: DOCX, size: body.length, ...(purpose ? { purpose } : {}) } });
  if (t.status !== 201) return t;
  await fetch(t.body.url, { method: "PUT", headers: t.body.headers, body });
  return call(`/files/${t.body.id}/complete`, { method: "POST", cookie });
}
const filled = async (id: string, cookie: string) => {
  const r = await call(`/papers/${id}/file`, { cookie });
  if (r.status !== 200) return r.status;
  const zip = await JSZip.loadAsync(await (await fetch(r.body.url)).arrayBuffer());
  const xml = await zip.file("word/document.xml")!.async("string");
  return [...xml.matchAll(/<w:p>([\s\S]*?)<\/w:p>/g)].map((m) => [...m[1]!.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((x) => x[1]).join(""));
};

before(async () => {
  [office, sales, hr] = await Promise.all(["nancy.eslam@places-egy.com", "mohamed.mohsen@places-egy.com", "hr.manager@places-egy.com"].map((e) => session(e)));
  const user = (email: string) => prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } }).then((u) => u.id);
  [officeUser, salesUser] = await Promise.all([user("nancy.eslam@places-egy.com"), user("mohamed.mohsen@places-egy.com")]);
});
after(async () => {
  const templates = await prisma.wordTemplate.findMany({ where: { name: { startsWith: NAME } }, select: { id: true, fileId: true } });
  const docs = await prisma.wordDocument.findMany({ where: { templateId: { in: templates.map((t) => t.id) } }, select: { id: true, fileId: true } });
  await prisma.auditLog.deleteMany({ where: { entityId: { in: [...templates.map((t) => t.id), ...docs.map((d) => d.id)] } } });
  await prisma.notification.deleteMany({ where: { text: { contains: NAME } } });
  await prisma.wordDocument.deleteMany({ where: { id: { in: docs.map((d) => d.id) } } });
  await prisma.wordTemplate.deleteMany({ where: { id: { in: templates.map((t) => t.id) } } });
  await prisma.file.deleteMany({ where: { OR: [{ name: { startsWith: NAME } }, { id: { in: [...templates.map((t) => t.fileId), ...docs.flatMap((d) => (d.fileId ? [d.fileId] : []))] } }] } });
  await prisma.$disconnect();
});

test("a Word file goes up only for a template, and only the Super Admin / Office Manager set templates up", { skip }, async () => {
  const body = await wordFile();
  assert.equal((await upload(office, body)).status, 400); // no purpose: a Word file is a template's only
  const f = await upload(sales, body, "template");
  assert.equal(f.status, 200);
  assert.equal((await call("/papers/templates", { method: "POST", cookie: sales, body: { name: NAME, fileId: f.body.id } })).status, 403);
  assert.equal((await call("/papers/templates/manage", { cookie: sales })).status, 403);
});

test("Nancy 14/12 · the Office Manager uploads the Word draft: no questions made from it, off until set up", { skip }, async () => {
  const f = await upload(office, await wordFile(), "template");
  const r = await call("/papers/templates", { method: "POST", cookie: office, body: { name: NAME, fileId: f.body.id } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const v = r.body as TemplateView;
  templateId = v.id;
  assert.deepEqual(v.fields, [], "the questions are hers");
  assert.equal(v.active, false);
  assert.equal(((await call("/papers/templates", { cookie: sales })).body as TemplateCard[]).some((c) => c.id === templateId), false);
  assert.equal((await call(`/papers/templates/${templateId}/draft`, { cookie: sales })).status, 404, "not before it's on");
});

const QUESTIONS = [{ label: "اسم الشركة", kind: "text", required: true }, { label: "قيمة العمولة", kind: "text", required: false }];
const settings = { name: NAME, fields: QUESTIONS, seeRoles: ["sales"], seeUserIds: [], prepareRoles: [], prepareUserIds: [] as string[], mode: "approve", approverIds: [] as string[], notifyIds: [], stamp: false, active: true };

test("Nancy 14/12 · her own questions; sales only; «لازم موافقة» refused without an approver", { skip }, async () => {
  assert.equal((await call(`/papers/templates/${templateId}`, { method: "PUT", cookie: office, body: settings })).status, 400);
  assert.equal((await call(`/papers/templates/${templateId}`, { method: "PUT", cookie: office, body: { ...settings, approverIds: [officeUser], fields: [{ id: 99, label: "x" }] } })).status, 400);
  const r = await call(`/papers/templates/${templateId}`, { method: "PUT", cookie: office, body: { ...settings, approverIds: [officeUser, salesUser] } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const card = ((await call("/papers/templates", { cookie: sales })).body as TemplateCard[]).find((c) => c.id === templateId);
  assert.deepEqual(card?.fields.map((f) => [f.id, f.label, f.required]), [[1, "اسم الشركة", true], [2, "قيمة العمولة", false]]);
  assert.equal(card?.word, true);
  assert.equal(((await call("/papers/templates", { cookie: hr })).body as TemplateCard[]).some((c) => c.id === templateId), false); // HR isn't sales
});

test("Nancy 14/12 · «نزّل الدرافت»: a salesperson downloads the Word draft as uploaded, with no request; HR can't", { skip }, async () => {
  const r = await call(`/papers/templates/${templateId}/draft`, { cookie: sales });
  assert.equal(r.status, 200);
  const xml = await (await JSZip.loadAsync(await (await fetch(r.body.url)).arrayBuffer())).file("word/document.xml")!.async("string");
  assert.match(xml, /السادة \/ ……/);
  assert.equal((await call(`/papers/templates/${templateId}/draft`, { cookie: hr })).status, 404);
  assert.equal(await prisma.wordDocument.count({ where: { templateId } }), 0, "no request made");
});

test("«لازم موافقة»: his answers wait for the Office Manager; a rejection needs its reason; the draft stays untouched", { skip }, async () => {
  assert.equal((await call("/papers", { method: "POST", cookie: sales, body: { templateId, values: { 2: "50,000" } } })).status, 400, "the required question");
  const r = await call("/papers", { method: "POST", cookie: sales, body: { templateId, values: { 1: "شركة المثال", 2: "50,000" } } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const d = r.body as PaperRow;
  docIds.push(d.id);
  assert.equal(d.status, "pending");
  assert.equal(d.canDownload, false);
  assert.deepEqual(d.values.map((x) => [x.label, x.value]), [["اسم الشركة", "شركة المثال"], ["قيمة العمولة", "50,000"]]);
  const waiting = (await call("/papers/approvals", { cookie: office })).body as PaperRow[];
  assert.ok(waiting.some((x) => x.id === d.id && x.status === "pending"));
  assert.ok(await prisma.notification.findFirst({ where: { userId: officeUser, event: "paper.request", text: { contains: d.code } } }));
  const text = await filled(d.id, office) as string[];
  assert.equal(text[1], "السادة / …………", "her questions aren't typed into the file's dots");
  assert.equal((await call(`/papers/${d.id}/decide`, { method: "POST", cookie: sales, body: { approve: true } })).status, 403); // never his own
  assert.equal((await call(`/papers/${d.id}/decide`, { method: "POST", cookie: office, body: { approve: false } })).status, 400); // no reason
  const ok = await call(`/papers/${d.id}/decide`, { method: "POST", cookie: office, body: { approve: true } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal((await call(`/papers/${d.id}/decide`, { method: "POST", cookie: office, body: { approve: true } })).status, 400); // decided already
  assert.ok(await prisma.auditLog.findFirst({ where: { entityId: d.id, action: "approve", userId: officeUser } }));
});

test("Nancy 14/12 · the request with its answers reaches her to prepare; a deleted type is gone from the list", { skip }, async () => {
  const put = await call(`/papers/templates/${templateId}`, { method: "PUT", cookie: office, body: { ...settings, fields: QUESTIONS.map((q, i) => ({ ...q, id: i + 1 })), mode: "notify", prepareUserIds: [officeUser] } });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const r = await call("/papers", { method: "POST", cookie: sales, body: { templateId, values: { 1: "شركة تانية" } } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const d = r.body as PaperRow;
  docIds.push(d.id);
  assert.equal(d.status, "preparing");
  const mine = ((await call("/papers/assigned", { cookie: office })).body as PaperRow[]).find((x) => x.id === d.id);
  assert.equal(mine?.canPrepare, true);
  assert.equal(mine?.values.find((x) => x.id === 1)?.value, "شركة تانية");
  assert.ok(await prisma.notification.findFirst({ where: { userId: officeUser, event: "paper.prepare", text: { contains: d.code } } }));
  assert.equal((await call(`/papers/templates/${templateId}`, { method: "DELETE", cookie: office })).status, 204);
  assert.equal(((await call("/papers/templates", { cookie: sales })).body as TemplateCard[]).some((c) => c.id === templateId), false);
  assert.equal((await call(`/papers/templates/${templateId}/draft`, { cookie: sales })).status, 404);
});
