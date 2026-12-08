// modules/project/services/project.service.ts
import { PlanLimitsService } from "../../subscription/services/planLimits.service";
import { Project } from "../entities/project.entity";
import { EMPTY_PULSE, ProjectRepository, type ProjectPulse } from "../repositories/project.repository";
import { arrangeProjects, overviewOf, type ProjectShow, type ProjectSort } from "../domain/projectPulse";
import {
  ProjectMemberRepository,
  MemberInput,
} from "../repositories/projectMember.repository";
import type { Actor } from "../../../shared/types/actor";
import { repositoryMatches, siteMatches } from "../domain/projectPlaces";

const { AuthRepository } = require("../../auth/repositories/auth.repository");
const { TestCaseRepository } = require("../../testCase/repositories/testCase.repository");
const { ActivityService } = require("../../activity/services/activity.service");
const { NotificationService } = require("../../notification/services/notification.service");
const { AppError } = require("../../../shared/errors/AppError");
const { ProjectMemberRole } = require("../../../config/constants");
const { can, assertPermission } = require("../../../shared/access/can");
const { seesAllProjects } = require("../../../shared/access/scope");
const { buildMetaFromTotal } = require("../../../shared/pagination/paginate");

// What a person can be IN one project — see ProjectService.getProjectRole.
export const ProjectRole = { LEAD: "lead", MEMBER: "member", VIEWER: "viewer" } as const;
export type ProjectRoleValue = (typeof ProjectRole)[keyof typeof ProjectRole];

interface ProjectInput {
  name?: string;
  description?: string | null;
  members?: MemberInput[];
  supportWhatsappNumber?: string | null;
  sites?: string[];
  repositories?: string[];
}

// A validated member: the hydrated user plus the project role they were given.
interface ResolvedMember {
  user: { id: string; email: string; firstName: string; lastName: string | null; organizationId: string | null };
  role: string;
}

export class ProjectService {
  static Instance = new ProjectService();

  projectRepo: any;
  authRepo: any;
  testCaseRepo: any;
  memberRepo: ProjectMemberRepository;
  notificationService: any;

  constructor(
    projectRepo = ProjectRepository.Instance,
    authRepo = AuthRepository.Instance,
    testCaseRepo = TestCaseRepository.Instance,
    memberRepo = ProjectMemberRepository.Instance,
    notificationService = NotificationService.Instance
  ) {
    this.projectRepo = projectRepo;
    this.authRepo = authRepo;
    this.testCaseRepo = testCaseRepo;
    this.memberRepo = memberRepo;
    this.notificationService = notificationService;
  }

  // Is this person recorded as the project's team lead? Membership only — the
  // org-wide override lives in canManageProject, and org-wide READ visibility
  // (which callers check separately) is deliberately not consulted here: a role
  // with org-wide read that is also a project's lead must still be its lead.
  async isTeamLead(actor: Actor, projectId: string): Promise<boolean> {
    const role = await this.memberRepo.getRole(projectId, actor.id);
    return role === ProjectMemberRole.TEAM_LEAD;
  }

  // The person's role IN ONE PROJECT — the thing that decides what they may do
  // there. Platform roles only say whether projects are usable at all (and, via
  // project.readall / project.manageall, whether to look or act across all of
  // them); everything finer is decided here.
  //
  //   lead    manage the project: suites, cases, assignment, deleting things,
  //           triage, decisions, live-chat and ticket management, membership.
  //           Also anyone holding project.manageall, in any project of the org.
  //   member  contribute: run tests, record results on their own cases, report
  //           bugs, raise/vote/comment on feature requests, add notes.
  //   viewer  read only. Reached only through org-wide read (project.readall)
  //           without being on the project — a stakeholder, not a participant.
  //
  // Callers must already have established access to the project (getProject /
  // a getAccessible that calls it): this resolves a role, it does not check that
  // the project belongs to the actor's organisation.
  async getProjectRole(actor: Actor, projectId: string): Promise<ProjectRoleValue | null> {
    if (can(actor, "project.manageall")) return ProjectRole.LEAD;
    const membership = await this.memberRepo.getRole(projectId, actor.id);
    if (membership === ProjectMemberRole.TEAM_LEAD) return ProjectRole.LEAD;
    if (membership) return ProjectRole.MEMBER;
    // Legacy behaviour, kept so nobody loses access: being assigned a test case
    // in the project counts as being on it.
    if (await this.testCaseRepo.hasAssignmentInProject(projectId, actor.id)) {
      return ProjectRole.MEMBER;
    }
    return seesAllProjects(actor) ? ProjectRole.VIEWER : null;
  }

  // Management inside a project (create/edit suites & cases, assign testers,
  // manage runs/bugs/feature requests, membership, links). Holding
  // project.manageall means authority over every project in the organisation;
  // everyone else must be THIS project's team lead.
  async canManageProject(actor: Actor, projectId: string): Promise<boolean> {
    if (can(actor, "project.manageall")) return true;
    return this.isTeamLead(actor, projectId);
  }

  async assertCanManageProject(actor: Actor, projectId: string): Promise<void> {
    if (!(await this.canManageProject(actor, projectId))) {
      throw new AppError("Only this project's team lead or an administrator can do this", 403);
    }
  }

  // Taking part: anything a project member may do. An org-wide viewer can SEE
  // every project but is not on any of them, so this is what keeps a read-only
  // stakeholder from reporting bugs, starting runs or commenting.
  async assertCanContribute(actor: Actor, projectId: string): Promise<void> {
    const role = await this.getProjectRole(actor, projectId);
    if (role === ProjectRole.LEAD || role === ProjectRole.MEMBER) return;
    if (role === ProjectRole.VIEWER) {
      throw new AppError("You have read-only access to this project", 403);
    }
    throw new AppError("You do not have access to this project", 403);
  }

  // Admins (including superadmin) see every project in their own org — a
  // superadmin's own org is never a real client company, so this deliberately
  // does NOT give them cross-company access. A plain 'user' must additionally
  // be a member of the project, or (legacy behaviour, kept so nobody loses
  // access) be assigned to at least one test case somewhere in the project.
  async assertAccess(actor: Actor, project: Project): Promise<void> {
    if (!actor.organizationId || project.organizationId !== actor.organizationId) {
      throw new AppError("You do not have access to this project", 403);
    }
    if (!seesAllProjects(actor)) {
      const memberRole = await this.memberRepo.getRole(project.id, actor.id);
      if (memberRole) return;
      const hasAssignment = await this.testCaseRepo.hasAssignmentInProject(project.id, actor.id);
      if (!hasAssignment) {
        throw new AppError("You do not have access to this project", 403);
      }
    }
  }

  // The projects list: every project the viewer can see gets its pulse (open
  // bugs, tickets, requests, runs, last activity), so the list can be ranked
  // and narrowed by what is happening, with pinned projects first, and the
  // whole portfolio summed up in meta.overview. Only the page shown gets
  // suite counts and guide summaries.
  async fetchProjects(
    actor: Actor,
    {
      page = 1,
      limit = 20,
      search,
      sort = "newest",
      show = "all",
      pinned = [],
    }: { page?: number; limit?: number; search?: string; sort?: ProjectSort; show?: ProjectShow; pinned?: string[] }
  ) {
    const seesAll = seesAllProjects(actor);
    const all: Project[] = await this.projectRepo.fetchAllFiltered({
      organizationId: actor.organizationId,
      search,
      restrictedUserId: seesAll ? undefined : actor.id,
    });

    // Lets a client-side picker (e.g. the Contact support widget) know which
    // of the listed projects this viewer may edit, without a per-project fetch.
    const isPlatformManager = can(actor, "project.manageall");
    const leadProjectIds = isPlatformManager
      ? null
      : new Set<string>(await this.memberRepo.findLeadProjectIds(actor.id));
    all.forEach((p) => {
      p.canManage = isPlatformManager || (leadProjectIds?.has(p.id) ?? false);
    });

    const ids = all.map((p) => p.id);
    // Same rule as the Runs tab: everyone's runs for org-wide viewers and the
    // project's lead, otherwise only the viewer's own.
    const allRunsProjectIds = seesAll ? ids : ids.filter((id) => leadProjectIds?.has(id));
    const pulses: Map<string, ProjectPulse> = await this.projectRepo.pulses(ids, actor.id, allRunsProjectIds);
    all.forEach((p) => {
      p.pulse = pulses.get(p.id) ?? { ...EMPTY_PULSE };
    });

    const now = Date.now();
    const pulsed = all as (Project & { pulse: ProjectPulse })[];
    const overview = overviewOf(pulsed, now);
    const arranged = arrangeProjects(pulsed, { sort, show, pinned }, now);
    const data = arranged.slice((page - 1) * limit, page * limit);
    const meta = { ...buildMetaFromTotal(page, limit, arranged.length), overview };

    if (!data.length) return { data, meta };
    await this.projectRepo.attachSuiteCounts(data);

    // Each card's testing guides: counts and step results. Drafts count only
    // where this viewer may see them (their own, or all in projects they manage).
    const guides: Map<string, unknown> = await this.projectRepo.guideSummaries(
      data.map((p) => p.id),
      actor.id,
      data.filter((p) => p.canManage).map((p) => p.id)
    );
    data.forEach((p) => {
      p.guideSummary = (guides.get(p.id) as Project["guideSummary"]) ?? null;
    });

    return { data, meta };
  }

  // Which of the caller's projects a website or repository belongs to, so the
  // extensions can pick it for them (GET /projects/match):
  //   1. "listed": a project that lists the site or repository. An exact site
  //      beats a "*." one.
  //   2. "history" (websites only): among projects that list no sites, the one
  //      whose bugs were mostly filed from that host in the last 180 days. The
  //      extensions write the page address into a bug's environment line.
  //   3. null: nothing to go on; the extension keeps the person's own choice.
  async matchProject(
    actor: Actor,
    { site, repository }: { site?: string; repository?: string }
  ): Promise<{ projectId: string | null; source: "listed" | "history" | null }> {
    const { data } = await this.projectRepo.fetchPaginated({
      organizationId: actor.organizationId,
      restrictedUserId: seesAllProjects(actor) ? undefined : actor.id,
      page: 1,
      limit: 100,
    });
    const projects = data as Project[];

    if (repository) {
      const hit = projects.find((p) => repositoryMatches(p.repositories ?? [], repository));
      if (hit) return { projectId: hit.id, source: "listed" };
    }
    if (!site) return { projectId: null, source: null };

    const listed = projects.filter((p) => siteMatches(p.sites ?? [], site));
    if (listed.length) {
      const exact = listed.find((p) => siteMatches((p.sites ?? []).filter((s) => !s.startsWith("*.")), site));
      return { projectId: (exact ?? listed[0]!).id, source: "listed" };
    }

    let host: string;
    try {
      host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(site) ? site : `http://${site}`).host.toLowerCase();
    } catch {
      return { projectId: null, source: null };
    }
    const unlisted = projects.filter((p) => !(p.sites ?? []).length).map((p) => p.id);
    if (!host || !unlisted.length) return { projectId: null, source: null };
    const literal = host.replace(/[\\%_]/g, (c) => `\\${c}`);
    const rows: { projectId: string; n: number }[] = await this.projectRepo.bugCountsByEnvironment(unlisted, `%${literal}%`);
    const [top, next] = rows;
    // Only a clear favourite: twice as many bugs as the runner-up.
    if (!top || (next && top.n < next.n * 2)) return { projectId: null, source: null };
    return { projectId: top.projectId, source: "history" };
  }

  async getProject(actor: Actor, id: string): Promise<Project> {
    const project = await this.projectRepo.findById(id);
    if (!project || project.deletedAt) {
      throw new AppError("Project not found", 404);
    }
    await this.assertAccess(actor, project);
    return project;
  }

  async createProject(actor: Actor, data: ProjectInput): Promise<Project> {
    // The one project action that cannot be project-level: there is no project
    // yet to hold a role in. Also enforced at the route; this is the second layer.
    assertPermission(actor, "project.manageall");
    await PlanLimitsService.Instance.assertCanAdd(actor, actor.organizationId, "projects");
    const members = await this.resolveMembers(actor, data.members);
    const project = await this.projectRepo.create({
      name: data.name,
      description: data.description ?? null,
      ownerId: actor.id,
      organizationId: actor.organizationId,
      sites: data.sites ?? [],
      repositories: data.repositories ?? [],
    });

    if (members && members.length > 0) {
      await this.memberRepo.setMembers(
        project.id,
        members.map((m) => ({ userId: m.user.id, role: m.role }))
      );
      this.notifyMembersAdded(actor, project, members);
    }

    ActivityService.Instance.log(actor, {
      action: "project.created",
      summary: `Created project "${project.name}"`,
      entityType: "project",
      entityId: project.id,
    });
    // Re-fetch only when members were attached, so the response includes them hydrated.
    if (members && members.length > 0) {
      return (await this.projectRepo.findById(project.id)) ?? project;
    }
    return project;
  }

  async updateProject(actor: Actor, id: string, data: ProjectInput): Promise<Project> {
    const project = await this.getProject(actor, id);
    // Editing a project — including who is on it and who leads it — is the
    // team lead's job. This method used to lean on the route guard alone.
    await this.assertCanManageProject(actor, project.id);

    if (data.name !== undefined) project.name = data.name;
    if (data.description !== undefined) project.description = data.description;
    if (data.supportWhatsappNumber !== undefined) project.supportWhatsappNumber = data.supportWhatsappNumber;
    // Already normalised by the validator (domain/projectPlaces.ts).
    if (data.sites !== undefined) project.sites = data.sites;
    if (data.repositories !== undefined) project.repositories = data.repositories;
    const saved = await this.projectRepo.save(project);

    if (data.members !== undefined) {
      const members = (await this.resolveMembers(actor, data.members)) ?? [];
      const existingIds = new Set((project.memberships ?? []).map((m) => m.userId));
      await this.memberRepo.setMembers(
        project.id,
        members.map((m) => ({ userId: m.user.id, role: m.role }))
      );
      const added = members.filter((m) => !existingIds.has(m.user.id));
      this.notifyMembersAdded(actor, saved, added);
    }

    ActivityService.Instance.log(actor, {
      action: "project.updated",
      summary: `Updated project "${saved.name}"`,
      entityType: "project",
      entityId: saved.id,
    });
    // Re-fetch only when the member list changed, so the response reflects it hydrated.
    if (data.members !== undefined) {
      return (await this.projectRepo.findById(saved.id)) ?? saved;
    }
    return saved;
  }

  async deleteProject(actor: Actor, id: string): Promise<void> {
    const project = await this.getProject(actor, id);
    await this.assertCanManageProject(actor, project.id);
    await this.projectRepo.softDelete(project.id);
    ActivityService.Instance.log(actor, {
      action: "project.deleted",
      summary: `Deleted project "${project.name}"`,
      entityType: "project",
      entityId: project.id,
    });
  }

  // Validates the submitted member list: every user must exist and belong to
  // the actor's organisation (superadmin is exempt from the org check).
  // Duplicate userIds collapse to the last entry submitted.
  async resolveMembers(
    actor: Actor,
    members?: MemberInput[]
  ): Promise<ResolvedMember[] | undefined> {
    if (!members) return undefined;
    const byId = new Map<string, ResolvedMember>();
    for (const m of members) {
      const user = await this.authRepo.findUserById(m.userId);
      if (!user) throw new AppError(`Member not found: ${m.userId}`, 404);
      if (user.organizationId !== actor.organizationId) {
        throw new AppError("Members must belong to your organization", 400);
      }
      byId.set(user.id, { user, role: m.role ?? ProjectMemberRole.MEMBER });
    }
    return [...byId.values()];
  }

  // Fire-and-forget — a notification failure never breaks the request.
  notifyMembersAdded(actor: Actor, project: Project, added: ResolvedMember[]): void {
    const recipients = added.filter((m) => m.user.id !== actor.id);
    if (recipients.length === 0) return;
    Promise.resolve(this.authRepo.findUserById(actor.id))
      .then((byUser: { firstName: string; lastName: string | null } | null) => {
        const byName = byUser
          ? [byUser.firstName, byUser.lastName].filter(Boolean).join(" ")
          : "An admin";
        return this.notificationService.notifyProjectMemberAdded(recipients, {
          projectId: project.id,
          projectName: project.name,
          addedByName: byName,
        });
      })
      .catch((e: Error) => console.error("[project] member-added notify failed:", e.message));
  }
}
