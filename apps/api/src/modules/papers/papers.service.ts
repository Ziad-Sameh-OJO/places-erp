import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import JSZip from "jszip";
import type { Prisma } from "@places/db";
import {
  type DecideDocument, type IssueDocument, type NewTemplate, type PaperLink, type PaperOptions, type PaperRow, type PrepareDocument, type RejectDocument,
  type TemplateCard, type TemplateSettings, type TemplateView, type TodayLine, ContractRequestData, requestPlan,
} from "@places/contracts";
import {
  type DocField, type PaperKind, type DocStatus, type TemplateMode, addImagePart, approvedStatus, checkDocValues, docField, docIsReady, fillWordTemplate,
  hasPreparers, imageMarks, imageRun, imageSize, preparesDoc, requestStatus, seesTemplate, unitName,
} from "@places/domain";
import { assertSmallZip } from "../../core/http/import";
import { AuditService } from "../../core/audit/audit.service";
import { FilesService } from "../../core/files/files.service";
import { NotificationsService } from "../../core/notifications/notifications.service";
import type { CurrentUser } from "../../core/auth/current-user.decorator";
import { LeadsService } from "../leads/leads.service";
import { ClientsService } from "../clients/clients.service";
import { ContractsService } from "../contracts/contracts.service";
import { PapersRepository } from "./papers.repository";

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PDF = "application/pdf";
const NO_TEMPLATE = "القالب مش موجود";
const NO_DOC = "المستند مش موجود";
const DECIDED = "المستند ده اتقرر فيه قبل كده";
/** A request's own files: its file boxes, a contract's attachments (السجل التجاري…) — apart from the Word / PDF made. */
const ATTACH = "PaperAttachment";
/** S8 · a .docx is a ZIP: unpacked with the import's cap (50 MB, 1,000 entries) so a crafted file can't fill the memory. */
const SMALL_DOCX = { notZip: "ده مش ملف Word سليم (.docx)", tooBig: "ملف الوورد كبير أوي لما يتفك · احفظه من جديد من غير صور كبيرة" };
type Template = NonNullable<Awaited<ReturnType<PapersRepository["template"]>>>;
type Doc = Awaited<ReturnType<PapersRepository["documents"]>>[number];
const fieldsOf = (stored: Prisma.JsonValue | null): DocField[] => ((stored ?? []) as unknown as Array<Partial<DocField> & { id: number; label: string }>).map(docField);
const isWordBlank = (f: DocField) => f.context !== undefined;
/** What goes in the Word blanks: the boxes' values by id (a file box has nothing to print; added boxes aren't in the file). */
const wordValues = (fields: DocField[], values: Record<string, string>): Record<number, string> =>
  Object.fromEntries(fields.filter((f) => isWordBlank(f) && f.kind !== "file" && values[String(f.id)]).map((f) => [f.id, values[String(f.id)]!]));

/**
 * «المستندات» (client 25 Nov; Nancy 2/12: the one place for every document request). The manager («papers: import»)
 * defines the document types: their boxes, who requests each, who prepares it, «بلّغ بس» or «لازم موافقة», who is told,
 * an optional Word file. A request is checked against its type's boxes, waits for an approval if the type says so, then
 * goes as a task to whoever prepares it; they upload the PDF (or refuse it) and it's back in the requester's
 * «مستنداتي». A type nobody prepares gives its filled Word file at once, as on 25 Nov. «عقد إيجار» / «عقد بيع» are
 * built in: #640's data, and linked to a Done Deal the uploaded contract goes on into «العقود والتحصيل».
 */
@Injectable()
export class PapersService {
  /** A template file never changes once READY (#597), so where its stamp and signature go is read once per file. */
  private readonly marks = new Map<string, { stamp: boolean; signature: boolean }>();

  constructor(
    private readonly repo: PapersRepository, private readonly files: FilesService, private readonly audit: AuditService, private readonly notifications: NotificationsService,
    private readonly leads: LeadsService, private readonly clients: ClientsService, private readonly contracts: ContractsService,
  ) {}

  /** «أنواع المستندات» are the managers' (M-09 «papers: import»: the Super Admin and the Office Manager by default). */
  private manages = (me: CurrentUser) => me.grants.can("papers", "import");
  /** Who may read a request: who asked, who prepares or approves its type, the managers. */
  private reads(d: Doc, me: CurrentUser) {
    return d.userId === me.id || preparesDoc(d.template, me) || d.template.approverIds.includes(me.id) || this.manages(me);
  }

  /** The types this person may request. */
  async cards(me: CurrentUser): Promise<TemplateCard[]> {
    const all = await this.repo.templates({ active: true });
    return all.filter((t) => seesTemplate(t, me)).map((t) => ({
      id: t.id, name: t.name, kind: t.kind as PaperKind, mode: t.mode as TemplateMode,
      fields: fieldsOf(t.fields).filter((f) => !f.skip).map((f) => ({ id: f.id, label: f.label, kind: f.kind, required: f.required, options: f.options })),
      prepared: hasPreparers(t), word: !!t.fileId,
    }));
  }

  async manage(): Promise<TemplateView[]> {
    const all = await this.repo.templates();
    const files = new Map((await this.files.names(all.flatMap((t) => (t.fileId ? [t.fileId] : [])))).map((f) => [f.id, f.name]));
    return Promise.all(all.map(async (t) => this.view(t, t.fileId ? files.get(t.fileId) ?? "" : null, t._count.documents)));
  }

  options(): Promise<PaperOptions> {
    return Promise.all([this.repo.roles(), this.repo.people()]).then(([roles, people]) => ({
      roles: roles.map((r) => ({ key: r.key, name: r.label })), people: people.map((p) => ({ id: p.userId, name: p.name })),
    }));
  }

  /**
   * «نوع مستند جديد»: a name, and a Word file if it has one. Nancy 14/12: the system no longer turns the file's blanks
   * into questions — she writes the questions herself; the file is the draft, kept as she uploaded it.
   */
  async create(me: CurrentUser, input: NewTemplate): Promise<TemplateView> {
    const fields: DocField[] = [];
    let xml: string | undefined, fileName: string | null = null;
    if (input.fileId) {
      const f = await this.repo.file(input.fileId);
      if (!f || f.uploadedById !== me.id || f.status !== "READY" || f.entity) throw new BadRequestException("ارفع ملف الوورد الأول");
      if (f.mime !== DOCX) throw new BadRequestException("القالب لازم يبقى ملف Word (.docx)");
      xml = await this.documentXml(f.id); // a sound .docx, and where it marks the stamp and signature
      fileName = f.name;
    }
    const t = await this.repo.db.$transaction(async (tx) => {
      // off until the manager saves its setup: an empty «who» means everyone, «بلّغ بس», and labels like «خانة 3»
      const row = await tx.wordTemplate.create({ data: { name: input.name, fileId: input.fileId ?? null, fields: fields as unknown as Prisma.InputJsonValue, active: false, createdById: me.id } });
      if (input.fileId) await this.files.attach(me, [input.fileId], "WordTemplate", row.id, tx);
      await this.audit.record({ module: "master", entity: "WordTemplate", entityId: row.id, action: "create", userId: me.id, after: { name: row.name, fields: fields.length, word: !!input.fileId } }, tx);
      return row;
    });
    return this.view(t, fileName, 0, xml);
  }

  /**
   * The type's setup. Boxes come in the order she wants: a Word blank keeps its id (the file decides which exist, she
   * names them or marks «مش خانة»); a box she adds gets the next number. A type with no Word file must go to someone.
   */
  async update(me: CurrentUser, id: string, input: TemplateSettings): Promise<TemplateView> {
    const t = await this.repo.template(id);
    if (!t) throw new NotFoundException(NO_TEMPLATE);
    const stored = new Map(fieldsOf(t.fields).map((f) => [f.id, f]));
    if (input.fields.some((f) => f.id !== undefined && !stored.has(f.id))) throw new BadRequestException("فيه خانة مش في الملف");
    // Nancy 14/12: the questions are hers — the boxes an older type took from its Word file may go too
    if (!t.fileId && !input.prepareRoles.length && !input.prepareUserIds.length) throw new BadRequestException("اختار مين يجهّز المستند (مفيش ملف Word يطلع لوحده)");
    let next = Math.max(0, ...stored.keys()) + 1;
    // the two contracts ask #640's own form, never boxes
    const fields: DocField[] = t.kind !== "custom" ? [] : input.fields.map((f) => {
      const s = f.id !== undefined ? stored.get(f.id) : undefined;
      const blank = s && isWordBlank(s) ? { context: s.context, named: s.named ?? false, skip: f.skip } : {};
      return { id: f.id ?? next++, label: f.label, kind: f.kind, required: f.required && !f.skip, options: f.kind === "choice" ? f.options : [], ...blank };
    });
    const data = {
      name: input.name, fields: fields as unknown as Prisma.InputJsonValue, seeRoles: input.seeRoles, seeUserIds: input.seeUserIds, prepareRoles: input.prepareRoles, prepareUserIds: input.prepareUserIds,
      mode: input.mode, approverIds: input.approverIds, notifyIds: input.notifyIds, stamp: input.stamp && !!t.fileId, active: input.active,
    };
    const saved = await this.repo.db.$transaction(async (tx) => {
      const row = await tx.wordTemplate.update({ where: { id }, data });
      await this.audit.record({ module: "master", entity: "WordTemplate", entityId: id, action: "update", userId: me.id,
        before: { name: t.name, fields: t.fields, seeRoles: t.seeRoles, seeUserIds: t.seeUserIds, prepareRoles: t.prepareRoles, prepareUserIds: t.prepareUserIds, mode: t.mode, approverIds: t.approverIds, notifyIds: t.notifyIds, stamp: t.stamp, active: t.active },
        after: data }, tx);
      return row;
    });
    const [file] = saved.fileId ? await this.files.names([saved.fileId]) : [];
    return this.view(saved, saved.fileId ? file?.name ?? "" : null, await this.repo.db.wordDocument.count({ where: { templateId: id } }));
  }

  /** Removed from the lists; the requests made from it stay in their owners' «مستنداتي». The two contracts are only switched off. */
  async archive(me: CurrentUser, id: string) {
    const t = await this.repo.template(id);
    if (!t) throw new NotFoundException(NO_TEMPLATE);
    if (t.kind !== "custom") throw new BadRequestException("العقدين الأساسيين مينفعش يتمسحوا · وقّفهم بس");
    await this.repo.db.$transaction(async (tx) => {
      await tx.wordTemplate.update({ where: { id }, data: { archivedAt: new Date(), active: false } });
      await this.audit.record({ module: "master", entity: "WordTemplate", entityId: id, action: "archive", userId: me.id, before: { name: t.name } }, tx);
    });
  }

  /** The link picker (client 2/12, optional): the requester's own leads and clients, in his data scope. */
  async links(me: CurrentUser, q: string): Promise<PaperLink[]> {
    const page = { page: 1, pageSize: 8, q };
    const [leads, clients] = await Promise.all([
      me.grants.can("leads", "view") ? this.leads.list(me, page).then((r) => r.items.map((l): PaperLink => ({ kind: "lead", id: l.id, label: l.name, sub: [l.code, l.company].filter(Boolean).join(" · ") }))) : [],
      me.grants.can("clients", "view") ? this.clients.list(me, { ...page, kind: "client" }).then((r) => r.items.map((c): PaperLink => ({ kind: "client", id: c.id, label: c.name, sub: c.company ?? "" }))) : [],
    ]);
    return [...clients, ...leads];
  }

  /** A contract's link: the requester's approved deals with no contract yet (#640's list). */
  async deals(me: CurrentUser): Promise<PaperLink[]> {
    return (await this.contracts.form(me)).deals.map((d) => ({ kind: "deal", id: d.id, label: `${d.code} · ${d.company}`, sub: unitName({ code: d.unitCode, project: d.location, space: d.space }) }));
  }

  /** The link checked in the requester's own scope (404 when it isn't his), with what it reads. */
  private async link(me: CurrentUser, input: IssueDocument): Promise<{ leadId?: string; clientId?: string; dealId?: string; linkLabel?: string }> {
    if (input.leadId) {
      if (!me.grants.can("leads", "view")) throw new NotFoundException("الليد ده مش موجود");
      const l = await this.leads.get(me, input.leadId);
      return { leadId: l.id, linkLabel: `${l.name} · ${l.code}` };
    }
    if (input.clientId) {
      if (!me.grants.can("clients", "view")) throw new NotFoundException("العميل ده مش موجود");
      const c = await this.clients.file(me, input.clientId);
      return { clientId: c.id, linkLabel: c.name };
    }
    if (input.dealId) {
      const d = (await this.deals(me)).find((x) => x.id === input.dealId);
      if (!d) throw new NotFoundException("الصفقة دي مش موجودة أو لسه ماتوافقش عليها");
      if (await this.repo.openForDeal(d.id)) throw new ConflictException("فيه طلب عقد مفتوح على الصفقة دي");
      return { dealId: d.id, linkLabel: d.label };
    }
    return {};
  }

  /**
   * «طلب مستند»: the values checked against the type's boxes (or #640's contract data), the optional link checked in
   * the requester's scope; then it waits for an approval, goes to whoever prepares it, or (nobody prepares it) its
   * filled Word file is ready at once.
   */
  async issue(me: CurrentUser, input: IssueDocument): Promise<PaperRow> {
    const t = await this.repo.template(input.templateId);
    if (!t || !t.active || !seesTemplate(t, me)) throw new NotFoundException(NO_TEMPLATE);
    const builtin = t.kind !== "custom";
    const fields = builtin ? [] : fieldsOf(t.fields);
    let values: Record<string, string> | ContractRequestData, attachments: string[];
    if (builtin) {
      if (!input.contract || input.contract.terms.kind !== t.kind) throw new BadRequestException("املا بيانات العقد");
      // M-09: the value and the table make the contract, so a person who may not set them can't ask for one
      const fixed = me.fields.fixed("contracts");
      if (["value", "installments"].some((k) => fixed.has(k))) throw new ForbiddenException("الحقل ده مقفول عليك");
      const made = requestPlan(input.contract.terms);
      if ("problem" in made) throw new BadRequestException(made.problem);
      if (input.leadId || input.clientId) throw new BadRequestException("العقد بيترابط بصفقة بس");
      values = input.contract;
      attachments = input.contract.attachments ?? [];
    } else {
      const checked = checkDocValues(fields, input.values);
      if ("problem" in checked) throw new BadRequestException(checked.problem);
      if (input.dealId) throw new BadRequestException("اربط المستند بليد أو عميل");
      values = checked.values;
      attachments = fields.filter((f) => f.kind === "file" && checked.values[String(f.id)]).map((f) => checked.values[String(f.id)]!);
    }
    const link = await this.link(me, input);
    const prepared = hasPreparers(t), status = requestStatus(t.mode as TemplateMode, prepared);
    // the Word file is made now: the requester's when nobody prepares it, else the preparer's draft
    const body = t.fileId && !builtin ? await this.build(t, wordValues(fields, values as Record<string, string>)) : null;
    const doc = await this.repo.db.$transaction(async (tx) => {
      const code = await this.repo.nextCode(tx);
      const row = await tx.wordDocument.create({ data: {
        code, templateId: t.id, userId: me.id, values: values as Prisma.InputJsonValue, fields: builtin ? undefined : fields as unknown as Prisma.InputJsonValue, status, ...link,
      } });
      await this.files.attach(me, attachments, ATTACH, row.id, tx);
      await this.audit.record({ module: "master", entity: "WordDocument", entityId: row.id, action: "create", userId: me.id, after: { code, template: t.name, values, status, ...link } }, tx);
      return row;
    });
    if (body) {
      try {
        const fileId = (await this.files.store(me, { name: `${t.name} ${doc.code}.docx`, mime: DOCX, body, entity: "WordDocument", entityId: doc.id })).id;
        await this.repo.db.wordDocument.update({ where: { id: doc.id }, data: { fileId } });
      } catch (e) {
        await this.repo.db.$transaction(async (tx) => { // no document without its file; its attachments are free again
          await tx.file.updateMany({ where: { entity: ATTACH, entityId: doc.id }, data: { entity: null, entityId: null } });
          await tx.wordDocument.delete({ where: { id: doc.id } });
        });
        throw e;
      }
    }
    const what = `«${t.name}» (${doc.code})`;
    if (status === "pending") await this.notifications.notify({ event: "paper.request", text: `${me.name} طالب ${what} · مستني موافقتك`, link: "/papers?tab=approvals", userIds: t.approverIds.filter((u) => u !== me.id) });
    else if (status === "preparing") await this.toPreparers(t, me.name, what);
    else if (t.notifyIds.length) await this.notifications.notify({ event: "paper.issued", text: `${me.name} طلّع ${what}`, link: "/papers", userIds: t.notifyIds });
    return (await this.rows([doc.id], me))[0]!;
  }

  /** The task: whoever prepares the type (its roles and people) is told, and it's in their «مطلوب مني». */
  private toPreparers(t: { prepareRoles: string[]; prepareUserIds: string[] }, by: string, what: string) {
    return this.notifications.notify({ event: "paper.prepare", text: `${by} طالب ${what} · مطلوب منك تجهّزه`, link: "/papers?tab=assigned", to: [...t.prepareRoles, ...t.prepareUserIds] });
  }

  mine(me: CurrentUser) {
    return this.repo.documents({ userId: me.id }).then((d) => this.toRows(d, me));
  }

  /** «مطلوب مني»: what waits for me to prepare (first), then what I prepared or refused lately. */
  async assigned(me: CurrentUser) {
    const docs = await this.repo.documents({
      template: { OR: [{ prepareUserIds: { has: me.id } }, { prepareRoles: { hasSome: me.roles } }] },
      OR: [{ status: "preparing" }, { preparedById: me.id }, { status: "rejected", decidedById: me.id }],
    });
    return this.toRows(docs.sort((a, b) => Number(b.status === "preparing") - Number(a.status === "preparing")), me);
  }

  /** What waits for my approval, then what I decided lately. */
  async approvals(me: CurrentUser) {
    // never what I asked for myself: that waits for another approver
    const docs = await this.repo.documents({ template: { approverIds: { has: me.id } }, OR: [{ status: "pending", userId: { not: me.id } }, { decidedById: me.id }] });
    return this.toRows(docs.sort((a, b) => Number(b.status === "pending") - Number(a.status === "pending")), me);
  }

  /** 0.18 · «مهامي النهارده»: the requests waiting for me to prepare or to approve. */
  async today(me: CurrentUser): Promise<TodayLine[]> {
    const [prepare, approve] = await Promise.all([
      me.grants.can("papers", "edit") ? this.assigned(me) : [],
      me.grants.can("papers", "approve") ? this.approvals(me) : [],
    ]);
    const line = (kind: "paperPrepare" | "paperApprove") => (d: PaperRow): TodayLine => ({ kind, tone: "warn", id: d.id, values: { name: d.template.name, code: d.code, by: d.by.name } });
    return [...prepare.filter((d) => d.canPrepare).map(line("paperPrepare")), ...approve.filter((d) => d.status === "pending").map(line("paperApprove"))];
  }

  async decide(me: CurrentUser, id: string, input: DecideDocument): Promise<PaperRow> {
    const d = await this.repo.document(id);
    if (!d || !d.template.approverIds.includes(me.id)) throw new NotFoundException(NO_DOC);
    if (d.userId === me.id) throw new ForbiddenException("الموافقة لحد غير اللي طلب المستند"); // else «لازم موافقة» means nothing for an approver
    if (d.status !== "pending") throw new BadRequestException(DECIDED);
    const prepared = hasPreparers(d.template);
    const status: DocStatus = input.approve ? approvedStatus(prepared) : "rejected";
    await this.repo.db.$transaction(async (tx) => {
      // only while still pending: two approvers pressing at once, the second gets 409 instead of overwriting the first
      const claimed = await tx.wordDocument.updateMany({ where: { id, status: "pending" }, data: { status, decidedById: me.id, decidedAt: new Date(), decisionNote: input.note ?? null } });
      if (!claimed.count) throw new ConflictException(DECIDED);
      await this.audit.record({ module: "master", entity: "WordDocument", entityId: id, action: input.approve ? "approve" : "reject", userId: me.id,
        before: { status: "pending" }, after: { status, note: input.note ?? null } }, tx);
    });
    const what = `«${d.template.name}» (${d.code})`;
    const text = !input.approve ? `${me.name} رفض ${what}: ${input.note}` : status === "preparing" ? `${me.name} وافق على ${what} · بيتجهز` : `${me.name} وافق على ${what} · تقدر تنزّله`;
    await this.notifications.notify({ event: "paper.decided", text, link: "/papers?tab=mine", userIds: [d.userId] });
    const by = (await this.repo.names([d.userId])).get(d.userId) ?? "";
    if (status === "preparing") await this.toPreparers(d.template, by, what);
    if (status === "approved" && d.template.notifyIds.length) {
      await this.notifications.notify({ event: "paper.issued", text: `${by} طلّع ${what} · وافق عليه ${me.name}`, link: "/papers", userIds: d.template.notifyIds });
    }
    return (await this.rows([id], me))[0]!;
  }

  /**
   * The preparer uploads the finished PDF and it's the requester's. A contract type linked to a Done Deal becomes the
   * contract now — active with its installments, collections and renewal (ContractsService.fromDocument); without a
   * deal it's just the document.
   */
  async prepare(me: CurrentUser, id: string, input: PrepareDocument): Promise<PaperRow> {
    const d = await this.preparing(me, id);
    const f = await this.repo.file(input.fileId);
    if (!f || f.uploadedById !== me.id || f.status !== "READY" || f.entity) throw new BadRequestException("ارفع الملف الأول");
    if (f.mime !== PDF) throw new BadRequestException("المستند الجاهز لازم يبقى PDF");
    const dealId = d.template.kind !== "custom" ? d.dealId : null;
    const contractId = await this.repo.db.$transaction(async (tx) => {
      // the claim first, then the contract in the same transaction: a second preparer (or a refusal) meanwhile gets 409
      // and no contract is made; a contract that can't be made leaves the request waiting for its preparer, as it was
      const claimed = await tx.wordDocument.updateMany({ where: { id, status: "preparing" }, data: { status: "ready", resultFileId: f.id, preparedById: me.id, preparedAt: new Date() } });
      if (!claimed.count) throw new ConflictException("المستند ده اتجهز بالفعل");
      const contractId = dealId
        ? await this.contracts.fromDocument(me, { ...ContractRequestData.parse(d.values), dealId, requestedById: d.userId, fileId: f.id, from: { entity: ATTACH, entityId: d.id } }, tx)
        : null;
      if (contractId) await tx.wordDocument.update({ where: { id }, data: { contractId } });
      else await this.files.attach(me, [f.id], "WordDocument", id, tx); // a contract's PDF is the contract's
      await this.audit.record({ module: "master", entity: "WordDocument", entityId: id, action: "prepare", userId: me.id, before: { status: "preparing" }, after: { status: "ready", fileId: f.id, contractId } }, tx);
      return contractId;
    });
    const what = `«${d.template.name}» (${d.code})`;
    await this.notifications.notify({ event: "paper.ready", text: `${what} جاهز · تقدر تنزّله${contractId ? " · والعقد في «العقود والتحصيل»" : ""}`, link: "/papers?tab=mine", userIds: [d.userId] });
    if (d.template.notifyIds.length) {
      const by = (await this.repo.names([d.userId])).get(d.userId) ?? "";
      await this.notifications.notify({ event: "paper.issued", text: `${by} طلّع ${what} · جهّزه ${me.name}`, link: "/papers", userIds: d.template.notifyIds });
    }
    return (await this.rows([id], me))[0]!;
  }

  /** The preparer refuses it, with the reason; it goes back to the requester. */
  async reject(me: CurrentUser, id: string, input: RejectDocument): Promise<PaperRow> {
    const d = await this.preparing(me, id);
    await this.repo.db.$transaction(async (tx) => {
      const claimed = await tx.wordDocument.updateMany({ where: { id, status: "preparing" }, data: { status: "rejected", decidedById: me.id, decidedAt: new Date(), decisionNote: input.note } });
      if (!claimed.count) throw new ConflictException("المستند ده اتجهز بالفعل");
      await this.audit.record({ module: "master", entity: "WordDocument", entityId: id, action: "reject", userId: me.id, before: { status: "preparing" }, after: { status: "rejected", note: input.note } }, tx);
    });
    await this.notifications.notify({ event: "paper.ready", text: `${me.name} رفض «${d.template.name}» (${d.code}): ${input.note}`, link: "/papers?tab=mine", userIds: [d.userId] });
    return (await this.rows([id], me))[0]!;
  }

  private async preparing(me: CurrentUser, id: string) {
    const d = await this.repo.document(id);
    if (!d || !preparesDoc(d.template, me)) throw new NotFoundException(NO_DOC);
    if (d.status !== "preparing") throw new BadRequestException("المستند ده مش مستني تجهيز");
    return d;
  }

  /**
   * The file: the preparer's PDF, else the filled Word file. Its requester once it's ready; whoever prepares or approves
   * it (never his own) and the managers any time — the preparer reads the Word draft.
   */
  async download(me: CurrentUser, id: string) {
    const d = (await this.repo.documents({ id }))[0];
    const fileId = d?.resultFileId ?? d?.fileId;
    if (!d || !fileId) throw new NotFoundException(NO_DOC);
    const reviewer = (d.template.approverIds.includes(me.id) && d.userId !== me.id) || preparesDoc(d.template, me) || this.manages(me);
    if (!reviewer && !(d.userId === me.id && docIsReady(d.status))) throw new NotFoundException(NO_DOC);
    return this.files.downloadUrl(fileId, false);
  }

  /** A request's own file (a file box, a contract's attachment): whoever may read the request. */
  async attachment(me: CurrentUser, id: string, fileId: string) {
    const d = (await this.repo.documents({ id }))[0];
    if (!d || !this.reads(d, me) || !(await this.files.of(ATTACH, id)).some((f) => f.id === fileId)) throw new NotFoundException("الملف مش موجود");
    return this.files.downloadUrl(fileId, false);
  }

  /**
   * Nancy 14/12: «نزّل الدرافت» — whoever may request a type downloads its Word draft as she uploaded it, with no request.
   */
  async draft(me: CurrentUser, id: string) {
    const t = await this.repo.template(id);
    if (!t?.fileId || !t.active || t.kind !== "custom" || !seesTemplate(t, me)) throw new NotFoundException(NO_TEMPLATE);
    return this.files.downloadUrl(t.fileId, false);
  }

  /** The Word file as uploaded, for the manager to check it. */
  async templateFile(id: string) {
    const t = await this.repo.template(id);
    if (!t?.fileId) throw new NotFoundException(NO_TEMPLATE);
    return this.files.downloadUrl(t.fileId, false);
  }

  private async documentXml(fileId: string): Promise<string> {
    const f = await this.files.bytes(fileId);
    if (!f) throw new BadRequestException("الملف مش متاح دلوقتي، جرّب تاني");
    assertSmallZip(f.body, SMALL_DOCX);
    const xml = await JSZip.loadAsync(f.body).then((z) => z.file("word/document.xml")?.async("string")).catch(() => undefined);
    if (!xml) throw new BadRequestException("ده مش ملف Word سليم (.docx)");
    return xml;
  }

  /** The filled .docx: the values in the blanks, and the stamp and signature where the file marks them (if it prints them). */
  private async build(t: Template, values: Record<number, string>): Promise<Buffer> {
    const f = await this.files.bytes(t.fileId!);
    if (!f) throw new BadRequestException("ملف القالب مش متاح دلوقتي، جرّب تاني");
    assertSmallZip(f.body, SMALL_DOCX);
    const zip = await JSZip.loadAsync(f.body);
    const xml = await zip.file("word/document.xml")!.async("string");
    const images: { stamp?: string; signature?: string } = {};
    if (t.stamp) {
      const marks = imageMarks(xml), s = await this.repo.stamp();
      const rels = zip.file("word/_rels/document.xml.rels");
      let relsXml = rels ? await rels.async("string") : "";
      let types = await zip.file("[Content_Types].xml")!.async("string");
      for (const [k, widthCm, n] of [["stamp", 3.5, 1], ["signature", 4.5, 2]] as const) {
        const fileId = s[k];
        if (!marks[k] || !fileId || !relsXml) continue;
        const img = await this.files.bytes(fileId);
        const size = img && imageSize(img.body);
        if (!img || !size) continue;
        const ext = img.mime === "image/png" ? "png" : "jpeg", rel = `rIdPlaces${n}`;
        zip.file(`word/media/places-${k}.${ext}`, img.body);
        ({ rels: relsXml, types } = addImagePart({ rels: relsXml, types }, { relId: rel, target: `media/places-${k}.${ext}`, ext, mime: img.mime }));
        images[k] = imageRun(rel, n, size, widthCm);
      }
      if (rels) zip.file("word/_rels/document.xml.rels", relsXml);
      zip.file("[Content_Types].xml", types);
    }
    zip.file("word/document.xml", fillWordTemplate(xml, values, images));
    return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  }

  private async view(t: Template, fileName: string | null, issued: number, xml?: string): Promise<TemplateView> {
    let marks = t.fileId ? this.marks.get(t.fileId) : { stamp: false, signature: false };
    if (!marks && t.fileId) {
      const read = xml ?? await this.documentXml(t.fileId).catch(() => null);
      marks = imageMarks(read ?? "");
      if (read !== null) this.marks.set(t.fileId, marks); // storage down for a moment: try again next time
    }
    return {
      id: t.id, name: t.name, kind: t.kind as PaperKind, mode: t.mode as TemplateMode, fields: fieldsOf(t.fields), file: t.fileId ? { id: t.fileId, name: fileName ?? "" } : null,
      seeRoles: t.seeRoles, seeUserIds: t.seeUserIds, prepareRoles: t.prepareRoles, prepareUserIds: t.prepareUserIds, approverIds: t.approverIds, notifyIds: t.notifyIds,
      stamp: t.stamp, active: t.active, prepared: hasPreparers(t), word: !!t.fileId,
      marks: marks ?? { stamp: false, signature: false }, issued, updatedAt: t.updatedAt.toISOString(),
    };
  }

  private async rows(ids: string[], me: CurrentUser) {
    return this.toRows(await this.repo.documents({ id: { in: ids } }), me);
  }

  private async toRows(docs: Doc[], me: CurrentUser): Promise<PaperRow[]> {
    const names = await this.repo.names([...new Set(docs.flatMap((d) => [d.userId, d.decidedById, d.preparedById].filter((x): x is string => !!x)))]);
    const asked = new Map(docs.map((d) => [d.id, fieldsOf(d.fields ?? d.template.fields).filter((f) => !f.skip)]));
    const fileIds = docs.flatMap((d) => asked.get(d.id)!.filter((f) => f.kind === "file").map((f) => (d.values as Record<string, unknown>)[String(f.id)]).filter((x): x is string => typeof x === "string"));
    const fileNames = new Map((fileIds.length ? await this.files.names(fileIds) : []).map((f) => [f.id, f.name]));
    return docs.map((d) => {
      const kind = d.template.kind as PaperKind, vals = d.values as Record<string, unknown>;
      const contract = kind === "custom" ? null : ContractRequestData.safeParse(d.values).data ?? null;
      const link: PaperRow["link"] = d.leadId ? { kind: "lead", id: d.leadId, label: d.linkLabel ?? "", sub: "" }
        : d.clientId ? { kind: "client", id: d.clientId, label: d.linkLabel ?? "", sub: "" }
        : d.dealId ? { kind: "deal", id: d.dealId, label: d.linkLabel ?? "", sub: "" } : null;
      return {
        id: d.id, code: d.code, template: { id: d.template.id, name: d.template.name, kind }, by: { id: d.userId, name: names.get(d.userId) ?? "" },
        values: kind !== "custom" ? [] : asked.get(d.id)!.flatMap((f) => {
          const v = vals[String(f.id)];
          if (typeof v !== "string" || !v) return [];
          return f.kind === "file" ? [{ id: f.id, label: f.label, value: fileNames.get(v) ?? "", fileId: v }] : [{ id: f.id, label: f.label, value: v }];
        }),
        contract, status: d.status as DocStatus, link, contractId: d.contractId,
        canDownload: !!(d.resultFileId ?? d.fileId) && (d.userId !== me.id || docIsReady(d.status)),
        canPrepare: d.status === "preparing" && preparesDoc(d.template, me),
        decidedBy: d.decidedById ? names.get(d.decidedById) ?? null : null, decidedAt: d.decidedAt?.toISOString() ?? null, note: d.decisionNote,
        preparedBy: d.preparedById ? names.get(d.preparedById) ?? null : null, preparedAt: d.preparedAt?.toISOString() ?? null,
        createdAt: d.createdAt.toISOString(),
      };
    });
  }
}
