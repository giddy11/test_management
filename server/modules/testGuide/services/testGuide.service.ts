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
import type { GuideDrift, GuideRow } from "../repositories/testGuide.repository";
import type { TestGuideCheckStatus, TestGuideStatus } from "../entities/testGuide.entity";
import { checkIds, countChecks, testGuideContentSchema } from "../validators/testGuideContent.schema";
import type { TestGuideContent, TestGuideSource } from "../validators/testGuideContent.schema";
import { toDetailDTO } from "../dto/testGuide.dto";
import type { AssigneeProgressDTO, GuideAssigneeDTO, TestGuideDetailDTO } from "../dto/testGuide.dto";
import type { MarkRow, NewAssignee } from "../repositories/testGuide.repository";
import { ProjectRole, ProjectService } from "../../project/services/project.service";
import type { Actor } from "../../../shared/types/actor";

const { AppError } = require("../../../shared/errors/AppError");
const { BugRepository } = require("../../bug/repositories/bug.repository");
const { formatReferenceCode } = require("../../../shared/utils/referenceCode");
const { FeatureRequestRepository } = require("../../featureRequest/repositories/featureRequest.repository");
const { ActivityService } = require("../../activity/services/activity.service");
const { buildMetaFromTotal } = require("../../../shared/pagination/paginate");
const { AuthRepository } = require("../../auth/repositories/auth.repository");
const { NotificationService } = require("../../notification/services/notification.service");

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
  source?: TestGuideSource;
}

// "server/x.ts:42", "server/x.ts:42-50", "spec: AC-1" → the file path, or null
// when the reference isn't a file in the repository.
function refPath(ref: string | undefined): string | null {
  if (!ref) return null;
  const path = ref.trim().replace(/:\d+(?:[-–]\d+)?$/, "").replace(/^\.\//, "");
  if (!path || /^(spec|design)\s*:/i.test(path) || /\s/.test(path)) return null;
  return path;
}

// The steps a tester was given: every step in the guide, or the steps of the
// sections picked for them.
function scopeCheckIds(content: TestGuideContent, sectionIds: string[] | null): Set<string> {
  const picked = sectionIds ? new Set(sectionIds) : null;
  const ids = new Set<string>();
  for (const s of content.sections) {
    if (picked && !picked.has(s.id as string)) continue;
    for (const c of s.checks) ids.add(c.id as string);
  }
  return ids;
}

// Ticks inside the steps they were given. A step ticked "issue" counts as
// an issue, not as done.
function progressWithin(scope: Set<string>, marks: Pick<MarkRow, "checkId" | "status">[]): AssigneeProgressDTO {
  let done = 0;
  let issues = 0;
  for (const m of marks) {
    if (!scope.has(m.checkId)) continue;
    if (m.status === "done") done++;
    else issues++;
  }
  return { done, issues, total: scope.size };
}

const NOT_FOUND = "Testing guide not found";
const MANAGERS_ONLY = "Only this project's team lead or an administrator can do this";

type Notifier = {
  notifyGuideAssigned: (user: unknown, ctx: Record<string, unknown>) => Promise<void>;
};
type UserLookup = { findUserById: (id: string) => Promise<any> };

export class TestGuideService {
  static Instance = new TestGuideService();

  constructor(
    private readonly repo: Pick<TestGuideRepository, keyof TestGuideRepository> = TestGuideRepository.Instance,
    private readonly projects: Projects = ProjectService.Instance,
    private readonly activity: Activity = ActivityService.Instance,
    private readonly bugs: { findById: (id: string) => Promise<any> } = BugRepository.Instance,
    private readonly featureRequests: { findById: (id: string) => Promise<any> } = FeatureRequestRepository.Instance,
    private readonly users: UserLookup = AuthRepository.Instance,
    private readonly notifier: Notifier = NotificationService.Instance
  ) {}

  async list(
    actor: Actor,
    params: { projectId: string; status?: TestGuideStatus; assignedTo?: "me"; page: number; limit: number }
  ) {
    await this.projects.getProject(actor, params.projectId);
    const canManage = await this.projects.canManageProject(actor, params.projectId);
    const { rows, total } = await this.repo.list({
      projectId: params.projectId,
      status: params.status,
      page: params.page,
      limit: params.limit,
      includeDraftsFor: canManage ? "all" : actor.id,
      viewerId: actor.id,
      assignedToMe: params.assignedTo === "me",
    });

    // How far the caller is through the guides they were asked to test.
    const mine = rows.filter((r) => r.myAssignment);
    const [contents, marks] = await Promise.all([
      this.repo.contentsByIds(mine.map((r) => r.id)),
      this.repo.marksForGuides(
        mine.map((r) => r.id),
        actor.id
      ),
    ]);
    const bodyOf = new Map(contents.map((c) => [c.id, c.content as TestGuideContent]));
    const data = rows.map((r) => {
      const body = bodyOf.get(r.id);
      const myProgress =
        r.myAssignment && body
          ? progressWithin(
              scopeCheckIds(body, r.myAssignment.sectionIds),
              marks.filter((m) => m.guideId === r.id)
            )
          : null;
      // canEdit: whether the caller may delete (or edit) this one, so the list can
      // offer it. canPublish: whether they may publish it or move it back to draft.
      return { ...r, myProgress, canEdit: this.canEdit(actor, r, canManage), canPublish: canManage };
    });
    return { data, meta: buildMetaFromTotal(params.page, params.limit, total) };
  }

  async get(actor: Actor, id: string): Promise<TestGuideDetailDTO> {
    const { guide, canManage } = await this.load(actor, id);
    const myChecks = await this.repo.findChecksForUser(guide.id, actor.id);
    const canTick = guide.status === "published" && (await this.canContribute(actor, guide.projectId));
    const assignees = await this.assigneesWithProgress(guide);
    return toDetailDTO(guide, myChecks, checkIds(guide.content as TestGuideContent), assignees, {
      canEdit: this.canEdit(actor, guide, canManage),
      canManage,
      canAssign: canManage && guide.status === "published",
      canTick,
    });
  }

  // Replaces the guide's testers. Each person gets the whole guide or some of
  // its sections, and an optional due date. Managers only; the guide must be
  // published (testers can't see a draft). People newly added are told.
  async assign(
    actor: Actor,
    id: string,
    input: { assignees: { userId: string; sectionIds?: string[] | null; dueDate?: string | null }[] }
  ): Promise<TestGuideDetailDTO> {
    const { guide } = await this.load(actor, id);
    await this.projects.assertCanManageProject(actor, guide.projectId);
    if (guide.status !== "published") {
      throw new AppError("Publish the guide first. Testers can't see a draft.", 409);
    }
    const project = await this.projects.getProject(actor, guide.projectId);
    const onProject = new Set((project.memberships ?? []).map((m) => m.userId));
    const content = guide.content as TestGuideContent;
    const sectionTitles = new Map(content.sections.map((s) => [s.id as string, s.title]));

    // One entry per person (the last wins). Everyone must be on the project,
    // and every section must be in this guide.
    const rows = new Map<string, NewAssignee>();
    for (const a of input.assignees) {
      if (!onProject.has(a.userId)) throw new AppError("You can only assign people who are on this project", 400);
      let sectionIds = a.sectionIds ? [...new Set(a.sectionIds)] : null;
      if (sectionIds) {
        const unknown = sectionIds.find((s) => !sectionTitles.has(s));
        if (unknown) throw new AppError(`Section "${unknown}" isn't in this guide`, 400);
        // Every section ticked is the same as the whole guide, and keeps
        // covering sections added later.
        if (sectionIds.length === sectionTitles.size) sectionIds = null;
      }
      rows.set(a.userId, { userId: a.userId, sectionIds, dueDate: a.dueDate ?? null });
    }

    const before = new Set((await this.repo.findAssignees(id)).map((a) => a.userId));
    await this.repo.replaceAssignees(id, [...rows.values()], actor.id);

    const added = [...rows.values()].filter((r) => !before.has(r.userId) && r.userId !== actor.id);
    this.activity.log(actor, {
      action: "test_guide.assigned",
      summary: rows.size
        ? `Assigned testing guide "${guide.title}" to ${rows.size} ${rows.size === 1 ? "person" : "people"}`
        : `Cleared the testers on testing guide "${guide.title}"`,
      entityType: "test_guide",
      entityId: id,
      metadata: { projectId: guide.projectId, assigneeIds: [...rows.keys()] },
    });
    this.notifyAssigned(actor, guide, added, sectionTitles);
    return this.get(actor, id);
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
      // A refresh from a newer commit answers the earlier "the code changed"
      // check; an edit in the web app does not.
      ...(input.source !== undefined && { source: input.source, drift: null }),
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

  // Deletes several guides of one project. Each follows the single-delete rule
  // (managers; the author while it's a draft); guides the caller may not delete,
  // or that aren't in this project, are skipped and counted, not failed.
  async removeMany(actor: Actor, projectId: string, ids: string[]): Promise<{ deleted: number; skipped: number }> {
    await this.projects.getProject(actor, projectId);
    const canManage = await this.projects.canManageProject(actor, projectId);
    const found = await this.repo.findInProject(projectId, [...new Set(ids)]);
    const allowed = found.filter((g) => this.canEdit(actor, g, canManage));
    if (allowed.length) {
      await this.repo.softDeleteMany(allowed.map((g) => g.id));
      this.activity.log(actor, {
        action: "test_guide.deleted",
        summary:
          allowed.length === 1
            ? `Deleted testing guide "${allowed[0].title}"`
            : `Deleted ${allowed.length} testing guides: ${allowed.map((g) => `"${g.title}"`).join(", ").slice(0, 300)}`,
        entityType: "test_guide",
        entityId: allowed[0].id,
        metadata: { projectId, guideIds: allowed.map((g) => g.id) },
      });
    }
    return { deleted: allowed.length, skipped: new Set(ids).size - allowed.length };
  }

  // Publishes several guides of one project, or moves them back to draft.
  // Managers only, as for one guide. Guides already in that state are counted
  // as `already`; ones not in this project (or deleted) as `skipped`.
  async setStatusMany(
    actor: Actor,
    projectId: string,
    ids: string[],
    status: TestGuideStatus
  ): Promise<{ changed: number; already: number; skipped: number }> {
    await this.projects.getProject(actor, projectId);
    await this.projects.assertCanManageProject(actor, projectId);
    const unique = [...new Set(ids)];
    const found = await this.repo.findInProject(projectId, unique);
    const toChange = found.filter((g) => g.status !== status);
    const changedIds = toChange.length ? await this.repo.setStatusMany(toChange.map((g) => g.id), status, actor.id) : [];
    const changed = toChange.filter((g) => changedIds.includes(g.id));
    if (changed.length) {
      const verb = status === "published" ? "Published" : "Moved back to draft";
      this.activity.log(actor, {
        action: status === "published" ? "test_guide.published" : "test_guide.unpublished",
        summary:
          changed.length === 1
            ? `${verb} testing guide "${changed[0].title}"`
            : `${verb} ${changed.length} testing guides: ${changed.map((g) => `"${g.title}"`).join(", ").slice(0, 300)}`,
        entityType: "test_guide",
        entityId: changed[0].id,
        metadata: { projectId, guideIds: changed.map((g) => g.id) },
      });
    }
    return {
      changed: changed.length,
      already: found.length - toChange.length,
      skipped: unique.length - found.length + (toChange.length - changed.length),
    };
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

  // Remember which bug / feature request was filed from a tester's issue, so the
  // step shows it (and nobody files it twice). Both must be in this guide's project.
  async linkCheck(
    actor: Actor,
    id: string,
    checkId: string,
    input: { bugId?: string; featureRequestId?: string }
  ) {
    const { guide } = await this.load(actor, id);
    await this.projects.assertCanContribute(actor, guide.projectId);
    if (input.bugId) {
      const bug = await this.bugs.findById(input.bugId);
      if (!bug || bug.deletedAt || bug.projectId !== guide.projectId) throw new AppError("That bug isn't in this project", 404);
    }
    if (input.featureRequestId) {
      const fr = await this.featureRequests.findById(input.featureRequestId);
      if (!fr || fr.deletedAt || fr.projectId !== guide.projectId) {
        throw new AppError("That feature request isn't in this project", 404);
      }
    }
    const row = await this.repo.linkCheck(id, actor.id, checkId, input);
    if (!row) throw new AppError("Report the issue on this step first", 409);
    return row;
  }

  // The extension compared the guide's commit with the code now and sends the
  // changed files. Kept: the ones the guide was written from or points at,
  // and the checks whose code references changed — "these steps may be outdated".
  async reportDrift(
    actor: Actor,
    id: string,
    input: { headCommit: string; branch?: string; changedFiles: string[] }
  ): Promise<TestGuideDetailDTO> {
    const { guide } = await this.load(actor, id);
    await this.projects.assertCanContribute(actor, guide.projectId);
    const source = (guide.source ?? {}) as Partial<TestGuideSource>;
    const changed = new Set(input.changedFiles.map((f) => f.replace(/^\.\//, "")));
    const content = guide.content as TestGuideContent;

    const affectedChecks: string[] = [];
    const referenced = new Set<string>();
    for (const s of content.sections) {
      for (const c of s.checks) {
        const paths = [...c.items.map((i) => refPath(i.sourceRef)), ...(c.sourceRefs ?? []).map(refPath)].filter(
          (p): p is string => Boolean(p)
        );
        paths.forEach((p) => referenced.add(p));
        if (paths.some((p) => changed.has(p))) affectedChecks.push(c.id as string);
      }
    }
    const relevant = new Set([...(source.files ?? []), ...referenced]);
    const drift: GuideDrift = {
      checkedAt: new Date().toISOString(),
      baseCommit: source.commitHash ?? null,
      headCommit: input.headCommit,
      branch: input.branch ?? null,
      changedFiles: [...changed].filter((f) => relevant.has(f)).sort().slice(0, 500),
      affectedChecks,
    };
    await this.repo.update(id, { drift, updatedById: actor.id });
    return this.get(actor, id);
  }

  // Guides with a step this bug was filed from — shown on the bug's page.
  async guidesForBug(actor: Actor, projectId: string, bugId: string) {
    await this.projects.getProject(actor, projectId);
    const canManage = await this.projects.canManageProject(actor, projectId);
    return this.repo.findGuidesForBug(projectId, bugId, canManage ? "all" : actor.id);
  }

  // Append "retest this fixed bug" to the guide's Regression checks section
  // (created on first use): the bug's own steps, then the behaviour that
  // should now be right. Built from the bug as written — no AI.
  async addRegressionCheck(actor: Actor, id: string, bugId: string): Promise<TestGuideDetailDTO> {
    const { guide, canManage } = await this.load(actor, id);
    if (!this.canEdit(actor, guide, canManage)) throw new AppError(MANAGERS_ONLY, 403);
    const bug = await this.bugs.findById(bugId);
    if (!bug || bug.deletedAt || bug.projectId !== guide.projectId) throw new AppError("That bug isn't in this project", 404);

    const code: string = formatReferenceCode("BF", bug.bugNumber, bug.createdAt);
    const checkId = `rg-${bug.bugNumber}`;
    const content = guide.content as TestGuideContent;
    if (checkIds(content).has(checkId)) throw new AppError(`${code} already has a retest step in this guide`, 409);

    const steps: string[] = (bug.stepsToReproduce ?? []).filter(Boolean).slice(0, 30);
    const items = [
      ...(steps.length ? steps : [`Go to where ${code} happened: ${bug.title}`]).map((action) => ({
        action: action.slice(0, 2000),
        kind: "info" as const,
      })),
      {
        action: "Check the result.",
        expected: (bug.expectedBehavior || `The problem described in ${code} no longer happens.`).slice(0, 2000),
        kind: "pass" as const,
      },
    ];
    const check = {
      id: checkId,
      title: `Retest ${code}: ${bug.title}`.slice(0, 200),
      context: `This was reported as a bug and marked fixed. Make sure it stays fixed.${
        bug.actualBehavior ? ` What used to happen: ${bug.actualBehavior}` : ""
      }`.slice(0, 2000),
      items,
    };

    const sections = [...content.sections];
    const at = sections.findIndex((s) => s.id === "regression");
    if (at >= 0) {
      if (sections[at].checks.length >= 40) throw new AppError("The Regression checks section is full (40 steps)", 409);
      sections[at] = { ...sections[at], checks: [...sections[at].checks, check] };
    } else {
      sections.push({
        id: "regression",
        title: "Regression checks: retest fixed bugs",
        intro: "Each step here comes from a bug that was fixed. Follow it to make sure the bug hasn't come back.",
        checks: [check],
      } as TestGuideContent["sections"][number]);
    }
    const parsed = testGuideContentSchema.safeParse({ ...content, sections });
    if (!parsed.success) throw new AppError("Couldn't add the retest step to this guide", 422);

    await this.repo.update(id, { content: parsed.data, checkCount: countChecks(parsed.data), updatedById: actor.id });
    this.activity.log(actor, {
      action: "test_guide.updated",
      summary: `Added a retest step for ${code} to testing guide "${guide.title}"`,
      entityType: "test_guide",
      entityId: id,
      metadata: { projectId: guide.projectId, bugId },
    });
    return this.get(actor, id);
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

  private canEdit(actor: Actor, guide: Pick<GuideRow, "status" | "createdById">, canManage: boolean): boolean {
    return canManage || (guide.status === "draft" && guide.createdById === actor.id);
  }

  // The guide's testers with how far each has got through what they were given.
  private async assigneesWithProgress(guide: GuideRow): Promise<GuideAssigneeDTO[]> {
    const rows = await this.repo.findAssignees(guide.id);
    if (!rows.length) return [];
    const marks = await this.repo.marksForUsers(
      guide.id,
      rows.map((r) => r.userId)
    );
    const content = guide.content as TestGuideContent;
    return rows.map((r) => ({
      ...r,
      progress: progressWithin(
        scopeCheckIds(content, r.sectionIds),
        marks.filter((m) => m.userId === r.userId)
      ),
    }));
  }

  // Fire-and-forget: a notification failure never breaks the assignment.
  private notifyAssigned(
    actor: Actor,
    guide: GuideRow,
    added: NewAssignee[],
    sectionTitles: Map<string, string>
  ): void {
    if (!added.length) return;
    void (async () => {
      const by = await this.users.findUserById(actor.id);
      const assignedByName = by ? [by.firstName, by.lastName].filter(Boolean).join(" ") : "A team lead";
      for (const a of added) {
        const user = await this.users.findUserById(a.userId);
        if (!user) continue;
        const names = a.sectionIds?.map((s) => sectionTitles.get(s) ?? s) ?? [];
        await this.notifier.notifyGuideAssigned(user, {
          projectId: guide.projectId,
          guideId: guide.id,
          guideTitle: guide.title,
          assignedByName,
          organizationId: user.organizationId,
          dueDate: a.dueDate,
          scopeLabel: names.length ? `Sections: ${names.join(", ").slice(0, 160)}` : null,
        });
      }
    })().catch((e: Error) => console.error("[test-guide] assignment notify failed:", e.message));
  }

  // The same rule as ProjectService.assertCanContribute, as a yes/no.
  private async canContribute(actor: Actor, projectId: string): Promise<boolean> {
    const role = await this.projects.getProjectRole(actor, projectId);
    return role === ProjectRole.LEAD || role === ProjectRole.MEMBER;
  }
}
