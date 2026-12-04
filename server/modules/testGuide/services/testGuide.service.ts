// modules/testGuide/services/testGuide.service.ts
// Testing guides inside a project.
//
// Who may do what (the caller's role IN the project, as everywhere else):
//   - see published guides ............ anyone with access to the project
//   - see a draft ..................... the project's managers and its author
//   - create a draft .................. anyone taking part (lead or member) —
//                                       typically a developer, from VS Code
//   - edit / delete ................... managers; the author while it's a draft
//   - publish / unpublish ............. managers (team lead or project.manageall)
//   - tick a check done / issue ....... anyone taking part, on published guides
//   - see everyone's progress ......... managers
import { TestGuideRepository } from "../repositories/testGuide.repository";
import type { GuideRow } from "../repositories/testGuide.repository";
import type { TestGuideCheckStatus, TestGuideStatus } from "../entities/testGuide.entity";
import { checkIds, countChecks } from "../validators/testGuideContent.schema";
import type { TestGuideContent, TestGuideSource } from "../validators/testGuideContent.schema";
import { toDetailDTO } from "../dto/testGuide.dto";
import type { TestGuideDetailDTO } from "../dto/testGuide.dto";
import { ProjectRole, ProjectService } from "../../project/services/project.service";
import type { Actor } from "../../../shared/types/actor";

const { AppError } = require("../../../shared/errors/AppError");
const { ActivityService } = require("../../activity/services/activity.service");
const { buildMetaFromTotal } = require("../../../shared/pagination/paginate");

type Projects = Pick<
  ProjectService,
  "getProject" | "getProjectRole" | "canManageProject" | "assertCanManageProject" | "assertCanContribute"
>;
type Activity = { log: (actor: Actor, opts: Record<string, unknown>) => void };

export interface CreateGuideInput {
  projectId: string;
  title: string;
  feature?: string | null;
  content: TestGuideContent;
  source?: TestGuideSource | null;
}

export interface UpdateGuideInput {
  title?: string;
  feature?: string | null;
  content?: TestGuideContent;
}

const NOT_FOUND = "Testing guide not found";
const MANAGERS_ONLY = "Only this project's team lead or an administrator can do this";

export class TestGuideService {
  static Instance = new TestGuideService();

  constructor(
    private readonly repo: Pick<TestGuideRepository, keyof TestGuideRepository> = TestGuideRepository.Instance,
    private readonly projects: Projects = ProjectService.Instance,
    private readonly activity: Activity = ActivityService.Instance
  ) {}

  async list(actor: Actor, params: { projectId: string; status?: TestGuideStatus; page: number; limit: number }) {
    await this.projects.getProject(actor, params.projectId);
    const canManage = await this.projects.canManageProject(actor, params.projectId);
    const { rows, total } = await this.repo.list({ ...params, includeDraftsFor: canManage ? "all" : actor.id });
    return { data: rows, meta: buildMetaFromTotal(params.page, params.limit, total) };
  }

  async get(actor: Actor, id: string): Promise<TestGuideDetailDTO> {
    const { guide, canManage } = await this.load(actor, id);
    const myChecks = await this.repo.findChecksForUser(guide.id, actor.id);
    const canTick = guide.status === "published" && (await this.canContribute(actor, guide.projectId));
    return toDetailDTO(guide, myChecks, checkIds(guide.content as TestGuideContent), {
      canEdit: this.canEdit(actor, guide, canManage),
      canManage,
      canTick,
    });
  }

  async create(actor: Actor, input: CreateGuideInput): Promise<TestGuideDetailDTO> {
    await this.projects.getProject(actor, input.projectId);
    await this.projects.assertCanContribute(actor, input.projectId);
    const id = await this.repo.create({
      projectId: input.projectId,
      title: input.title,
      feature: input.feature ?? null,
      content: input.content,
      source: input.source ?? null,
      checkCount: countChecks(input.content),
      createdById: actor.id,
    });
    this.activity.log(actor, {
      action: "test_guide.created",
      summary: `Added testing guide "${input.title}" (draft)`,
      entityType: "test_guide",
      entityId: id,
      metadata: { projectId: input.projectId, generatedBy: input.source?.tool ?? null },
    });
    return this.get(actor, id);
  }

  async update(actor: Actor, id: string, input: UpdateGuideInput): Promise<TestGuideDetailDTO> {
    const { guide, canManage } = await this.load(actor, id);
    if (!this.canEdit(actor, guide, canManage)) throw new AppError(MANAGERS_ONLY, 403);
    await this.repo.update(id, {
      ...(input.title !== undefined && { title: input.title }),
      ...(input.feature !== undefined && { feature: input.feature }),
      ...(input.content !== undefined && { content: input.content, checkCount: countChecks(input.content) }),
      updatedById: actor.id,
    });
    this.activity.log(actor, {
      action: "test_guide.updated",
      summary: `Updated testing guide "${input.title ?? guide.title}"`,
      entityType: "test_guide",
      entityId: id,
      metadata: { projectId: guide.projectId },
    });
    return this.get(actor, id);
  }

  async setStatus(actor: Actor, id: string, status: TestGuideStatus): Promise<TestGuideDetailDTO> {
    const { guide } = await this.load(actor, id);
    await this.projects.assertCanManageProject(actor, guide.projectId);
    if (guide.status !== status) {
      await this.repo.update(id, {
        status,
        publishedAt: status === "published" ? new Date() : null,
        updatedById: actor.id,
      });
      this.activity.log(actor, {
        action: status === "published" ? "test_guide.published" : "test_guide.unpublished",
        summary: `${status === "published" ? "Published" : "Moved back to draft"} testing guide "${guide.title}"`,
        entityType: "test_guide",
        entityId: id,
        metadata: { projectId: guide.projectId },
      });
    }
    return this.get(actor, id);
  }

  async remove(actor: Actor, id: string): Promise<void> {
    const { guide, canManage } = await this.load(actor, id);
    if (!this.canEdit(actor, guide, canManage)) throw new AppError(MANAGERS_ONLY, 403);
    await this.repo.softDelete(id);
    this.activity.log(actor, {
      action: "test_guide.deleted",
      summary: `Deleted testing guide "${guide.title}"`,
      entityType: "test_guide",
      entityId: id,
      metadata: { projectId: guide.projectId },
    });
  }

  // A tester marks one check done, flags an issue with it, or clears their tick.
  async setCheck(
    actor: Actor,
    id: string,
    checkId: string,
    input: { status: TestGuideCheckStatus | null; note?: string | null }
  ) {
    const { guide } = await this.load(actor, id);
    if (guide.status !== "published") {
      throw new AppError("This guide is still a draft — publish it before testers tick it off", 409);
    }
    await this.projects.assertCanContribute(actor, guide.projectId);
    if (!checkIds(guide.content as TestGuideContent).has(checkId)) {
      throw new AppError("That step isn't in this guide", 404);
    }
    if (input.status === null) {
      await this.repo.deleteCheck(id, actor.id, checkId);
      return null;
    }
    return this.repo.upsertCheck({
      guideId: id,
      userId: actor.id,
      checkId,
      status: input.status,
      note: input.note || null,
    });
  }

  async progress(actor: Actor, id: string, page: number, limit: number) {
    const { guide } = await this.load(actor, id);
    await this.projects.assertCanManageProject(actor, guide.projectId);
    const { rows, total } = await this.repo.progress(id, page, limit);
    return { data: rows, meta: buildMetaFromTotal(page, limit, total) };
  }

  // ── helpers ────────────────────────────────────────────────────────────────

  // Loads a guide the caller may see. A draft someone may not see answers
  // "not found", the same as a guide that doesn't exist.
  private async load(actor: Actor, id: string): Promise<{ guide: GuideRow; canManage: boolean }> {
    const guide = await this.repo.findById(id);
    if (!guide) throw new AppError(NOT_FOUND, 404);
    await this.projects.getProject(actor, guide.projectId);
    const canManage = await this.projects.canManageProject(actor, guide.projectId);
    if (guide.status === "draft" && !canManage && guide.createdById !== actor.id) {
      throw new AppError(NOT_FOUND, 404);
    }
    return { guide, canManage };
  }

  private canEdit(actor: Actor, guide: GuideRow, canManage: boolean): boolean {
    return canManage || (guide.status === "draft" && guide.createdById === actor.id);
  }

  // The same rule as ProjectService.assertCanContribute, as a yes/no.
  private async canContribute(actor: Actor, projectId: string): Promise<boolean> {
    const role = await this.projects.getProjectRole(actor, projectId);
    return role === ProjectRole.LEAD || role === ProjectRole.MEMBER;
  }
}
