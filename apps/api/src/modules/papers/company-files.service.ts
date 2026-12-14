import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type { CompanyFileAudienceInput, CompanyFileInput, CompanyFilesView } from "@places/contracts";
import { audienceProblem, keepsCompanyFiles, seesCompanyFile } from "@places/domain";
import { AuditService } from "../../core/audit/audit.service";
import { FilesService } from "../../core/files/files.service";
import { NotificationsService } from "../../core/notifications/notifications.service";
import type { CurrentUser } from "../../core/auth/current-user.decorator";
import { CompanyFilesRepository } from "./company-files.repository";

const ENTITY = "CompanyFile";
const NO_FILE = "الملف ده مش موجود";
const LINK = "/papers?tab=files";

/**
 * client 14/12 «ملفات الشركة»: Manar and Rahma (and the Super Admin) upload the company's files and choose who sees
 * each; everyone else reads only the files whose audience names them or their role (the query does it).
 */
@Injectable()
export class CompanyFilesService {
  constructor(private readonly repo: CompanyFilesRepository, private readonly files: FilesService, private readonly audit: AuditService, private readonly notifications: NotificationsService) {}

  private keeper(me: CurrentUser) {
    if (!keepsCompanyFiles(me.roles)) throw new ForbiddenException("ملفات الشركة بترفعها منار ورحمة");
  }

  private static audience(input: CompanyFileAudienceInput) {
    const a = { everyone: input.everyone, roles: [...new Set(input.roles)], userIds: [...new Set(input.userIds)] };
    const problem = audienceProblem(a);
    if (problem) throw new BadRequestException(problem);
    return a.everyone ? { everyone: true, roles: [], userIds: [] } : a;
  }

  async list(me: CurrentUser): Promise<CompanyFilesView> {
    const manage = keepsCompanyFiles(me.roles);
    const rows = await this.repo.list(manage ? null : { userId: me.id, roles: [...me.roles] });
    const [files, by, roles, people] = await Promise.all([
      this.repo.files(rows.map((r) => r.fileId)), this.repo.names([...new Set(rows.map((r) => r.createdById))]),
      manage ? this.repo.roles() : Promise.resolve([]), manage ? this.repo.people() : Promise.resolve([]),
    ]);
    const file = new Map(files.map((f) => [f.id, f])), name = new Map(by.map((u) => [u.id, u.employee?.name ?? ""]));
    return {
      items: rows.map((r) => ({
        id: r.id, title: r.title, fileName: file.get(r.fileId)?.name ?? "", mime: file.get(r.fileId)?.mime ?? "", size: file.get(r.fileId)?.size ?? 0,
        everyone: r.everyone, roles: r.roles, userIds: r.userIds, by: name.get(r.createdById) ?? "", createdAt: r.createdAt.toISOString(),
      })),
      manage: manage ? {
        roles: roles.map((r) => ({ key: r.key, label: r.label })),
        people: people.map((u) => ({ id: u.id, name: u.employee?.name ?? "", role: (u.roles.find((r) => r.primary) ?? u.roles[0])?.role.label ?? "" })),
      } : null,
    };
  }

  /** The file opens for whoever may see it (`open` = in the browser, not as a download). */
  async link(me: CurrentUser, id: string, open: boolean) {
    const f = await this.repo.find(id);
    if (!f || !seesCompanyFile(f, { id: me.id, roles: me.roles })) throw new NotFoundException(NO_FILE);
    return this.files.downloadUrl(f.fileId, open);
  }

  async create(me: CurrentUser, input: CompanyFileInput) {
    this.keeper(me);
    const a = CompanyFilesService.audience(input);
    const row = await this.repo.db.$transaction(async (tx) => {
      const created = await tx.companyFile.create({ data: { title: input.title, fileId: input.fileId, ...a, createdById: me.id } });
      await this.files.attach(me, [input.fileId], ENTITY, created.id, tx);
      await this.audit.record({ module: "papers", entity: ENTITY, entityId: created.id, action: "create", userId: me.id,
        after: { title: input.title, fileId: input.fileId, ...a } }, tx);
      return created;
    });
    const to = (await this.repo.audienceUsers(a)).map((u) => u.id).filter((id) => id !== me.id);
    if (to.length) await this.notifications.notify({ event: "papers.company_file", link: LINK, userIds: to, text: `ملف جديد في ملفات الشركة: «${input.title}»` });
    return { id: row.id };
  }

  async update(me: CurrentUser, id: string, input: CompanyFileAudienceInput) {
    this.keeper(me);
    const a = CompanyFilesService.audience(input);
    await this.repo.db.$transaction(async (tx) => {
      const before = await this.repo.find(id, tx);
      if (!before) throw new NotFoundException(NO_FILE);
      await tx.companyFile.update({ where: { id }, data: { title: input.title, ...a } });
      await this.audit.record({ module: "papers", entity: ENTITY, entityId: id, action: "update", userId: me.id,
        before: { title: before.title, everyone: before.everyone, roles: before.roles, userIds: before.userIds }, after: { title: input.title, ...a } }, tx);
    });
  }

  /** Taken off the page (kept, with its file, for the Audit Log). */
  async remove(me: CurrentUser, id: string) {
    this.keeper(me);
    await this.repo.db.$transaction(async (tx) => {
      const before = await this.repo.find(id, tx);
      if (!before) throw new NotFoundException(NO_FILE);
      await tx.companyFile.update({ where: { id }, data: { archivedAt: new Date() } });
      await this.audit.record({ module: "papers", entity: ENTITY, entityId: id, action: "delete", userId: me.id, before: { title: before.title } }, tx);
    });
  }
}
