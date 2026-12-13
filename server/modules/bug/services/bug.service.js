// modules/bug/services/bug.service.js
const { BugRepository } = require("../repositories/bug.repository");
const { BugCommentRepository } = require("../repositories/bugComment.repository");
const { BugStatusHistoryRepository } = require("../repositories/bugStatusHistory.repository");
const { ProjectService } = require("../../project/services/project.service");
const { AuthRepository } = require("../../auth/repositories/auth.repository");
const { TestCaseRepository } = require("../../testCase/repositories/testCase.repository");
const { TestSuiteRepository } = require("../../testSuite/repositories/testSuite.repository");
const { TestRunRepository } = require("../../testRun/repositories/testRun.repository");
const { NotificationService } = require("../../notification/services/notification.service");
const { ActivityService } = require("../../activity/services/activity.service");
const { AccessSettingsService } = require("../../access/services/accessSettings.service");
const {
  ProjectMemberRepository,
} = require("../../project/repositories/projectMember.repository");
const { AppError } = require("../../../shared/errors/AppError");
const { can } = require("../../../shared/access/can");
const { parseReferenceCode } = require("../../../shared/utils/referenceCode");
const { mapLimit, BULK_CONCURRENCY } = require("../../../shared/utils/mapLimit");
const { UserRole, BugStatus } = require("../../../config/constants");

// PATCH /bugs/:id fields that need manage rights vs. ones the reporter may also
// change: the report itself, and the bug's status.
const TRIAGE_FIELDS = ["severity", "priority", "assignedToId", "fixOrder"];
const CONTENT_FIELDS = [
  "title",
  "description",
  "stepsToReproduce",
  "expectedBehavior",
  "actualBehavior",
  "environment",
  "testCaseId",
];

// The report — what was found, and how — can only be corrected while the bug is
// Open, or Reopened (it resurfaced, so the report is worth correcting again).
// Once work on it starts it is a record of what the team acted on, and rewriting
// it underneath them (a new title, different steps) would make their work and any
// links to other reports read as something they weren't. Triage still moves
// freely; only the report's own fields lock.
const EDITABLE_BUG_STATUSES = new Set([BugStatus.OPEN, BugStatus.REOPENED]);

// The status a bug stands at for what it may do. A Paused bug stands where it was
// paused from, so putting it on hold neither locks a report nobody has started on
// nor unlocks one that work has begun against.
function stageOf(bug) {
  return bug.status === BugStatus.PAUSED ? bug.pausedFrom ?? BugStatus.OPEN : bug.status;
}

function assertReportEditable(bug) {
  const stage = stageOf(bug);
  if (EDITABLE_BUG_STATUSES.has(stage)) return;
  const was = bug.status === BugStatus.PAUSED ? `Paused (it was ${stage})` : stage;
  throw new AppError(
    `This bug is ${was}, so its report can no longer be edited. A report can only be edited while the bug is Open or Reopened.`,
    422
  );
}

// The lifecycle's stages in order. "Reopened" isn't one of them: it's how a bug
// that had been fixed re-enters the sequence, so it sits just before In Progress.
const BUG_STAGES = [
  BugStatus.OPEN,
  BugStatus.IN_PROGRESS,
  BugStatus.FIXED,
  BugStatus.VERIFIED,
  BugStatus.CLOSED,
];
const bugRank = (status) => (status === BugStatus.REOPENED ? 0.5 : BUG_STAGES.indexOf(status));
// A bug can only be reopened once it has been declared fixed — the same
// stages that count as "resolved" for the SLA.
const RESOLVED_BUG_STATUSES = new Set([BugStatus.FIXED, BugStatus.VERIFIED, BugStatus.CLOSED]);
const REOPENABLE_BUG_STATUSES = RESOLVED_BUG_STATUSES;
// Still the assignee's to fix.
const AWAITING_FIX_STATUSES = new Set([BugStatus.OPEN, BugStatus.IN_PROGRESS, BugStatus.REOPENED]);
// A bug can be put on hold while it still waits on a fix. Once it has been
// declared fixed it is waiting on someone's review, which is not a hold.
const PAUSABLE_BUG_STATUSES = AWAITING_FIX_STATUSES;

// A bug only moves forward — it can't return to an earlier status. The one way
// back is Reopened (a fixed bug resurfaces), after which it works forward again
// from In Progress. Skipping ahead is allowed, and keeping the current status is
// always fine. Paused sits outside the sequence: it can be entered from any status
// still waiting on a fix, and left again for the status it was paused from or
// later (`pausedFrom`), never earlier. Mirrored on the client in
// isBugStatusSelectable (lib/enums.ts).
function assertValidStatusTransition(current, next, pausedFrom = null) {
  if (current === next) return;
  if (next === BugStatus.PAUSED) {
    if (!PAUSABLE_BUG_STATUSES.has(current)) {
      throw new AppError("Only a bug that is still waiting on a fix can be paused.", 422);
    }
    return;
  }
  const resuming = current === BugStatus.PAUSED;
  const from = resuming ? pausedFrom ?? BugStatus.OPEN : current;
  // Straight back to where it was paused from is always fine, Reopened included.
  if (resuming && next === from) return;
  if (next === BugStatus.REOPENED) {
    if (!REOPENABLE_BUG_STATUSES.has(current)) {
      throw new AppError("Only a bug that has been fixed can be reopened.", 422);
    }
    return;
  }
  if (bugRank(next) < bugRank(from)) {
    throw new AppError(
      resuming
        ? `A paused bug can only resume at "${from}", where it was paused, or later.`
        : `A bug can't go back to an earlier status — it is already "${current}".`,
      422
    );
  }
}

// Work can't be tracked against nobody — a bug being worked on must have
// someone on it. Checked against the status and assignee the bug will end up
// with, so either field alone can create (or fix) the gap. Mirrored on the
// client in isBugAssigneeRequired (lib/enums.ts).
function assertBugHasAssignee(status, assignedToId) {
  if (status === BugStatus.IN_PROGRESS && !assignedToId) {
    throw new AppError("A bug can't be In Progress without an assignee — pick someone to work on it first.", 422);
  }
}

class BugService {
  static Instance = new BugService();

  constructor(
    bugRepo = BugRepository.Instance,
    projectService = ProjectService.Instance,
    authRepo = AuthRepository.Instance,
    testCaseRepo = TestCaseRepository.Instance,
    testSuiteRepo = TestSuiteRepository.Instance,
    testRunRepo = TestRunRepository.Instance,
    notificationService = NotificationService.Instance,
    memberRepo = ProjectMemberRepository.Instance,
    historyRepo = BugStatusHistoryRepository.Instance,
    commentRepo = BugCommentRepository.Instance,
    accessSettings = AccessSettingsService.Instance
  ) {
    this.bugRepo = bugRepo;
    this.projectService = projectService;
    this.authRepo = authRepo;
    this.testCaseRepo = testCaseRepo;
    this.testSuiteRepo = testSuiteRepo;
    this.testRunRepo = testRunRepo;
    this.notificationService = notificationService;
    this.memberRepo = memberRepo;
    this.historyRepo = historyRepo;
    this.commentRepo = commentRepo;
    this.accessSettings = accessSettings;
  }

  // Fetches the bug, 404s if missing/deleted, then checks project access —
  // same "check access via parent" pattern as FeatureRequestService.getAccessible.
  async getAccessible(actor, id) {
    const bug = await this.bugRepo.findById(id);
    if (!bug || bug.deletedAt) throw new AppError("Bug not found", 404);
    await this.projectService.getProject(actor, bug.projectId);
    return bug;
  }

  async fetchBugs(actor, params) {
    await this.projectService.getProject(actor, params.projectId);
    return this.bugRepo.fetchPaginated(params);
  }

  async getBug(actor, id) {
    return this.getAccessible(actor, id);
  }

  // Same as getAccessible but resolves via the human-readable reference code
  // (e.g. "BF-014") instead of the uuid — backs the /by-code deep link used
  // by the "share link" button on the bug detail page.
  async getBugByCode(actor, code) {
    const bugNumber = parseReferenceCode("BF", code);
    if (bugNumber == null) throw new AppError("Bug not found", 404);
    const bug = await this.bugRepo.findByNumber(bugNumber);
    if (!bug || bug.deletedAt) throw new AppError("Bug not found", 404);
    await this.projectService.getProject(actor, bug.projectId);
    return bug;
  }

  // Every status the bug has entered, oldest first (a reopened bug appears
  // more than once per stage).
  async getStatusTimeline(actor, id) {
    await this.getAccessible(actor, id);
    return this.historyRepo.findByBug(id);
  }

  // Confirms an optional testCaseId/testRunId actually belongs to the same
  // project as the bug — cheap existence + ownership check, same defensive
  // style as ProjectService.resolveMembers.
  async _assertLinksBelongToProject(projectId, { testCaseId, testRunId }) {
    if (testCaseId) {
      const testCase = await this.testCaseRepo.findById(testCaseId);
      if (!testCase) throw new AppError("Related test case not found", 404);
      const suite = await this.testSuiteRepo.findById(testCase.suiteId);
      if (!suite || suite.projectId !== projectId) {
        throw new AppError("Related test case does not belong to this project", 422);
      }
    }
    if (testRunId) {
      const run = await this.testRunRepo.findById(testRunId);
      if (!run || run.projectId !== projectId) {
        throw new AppError("Related test run does not belong to this project", 422);
      }
    }
  }

  async createBug(actor, data) {
    const project = await this.projectService.getProject(actor, data.projectId);
    // Reporting a bug is taking part in the project. A read-only viewer can read
    // every bug but not raise one.
    await this.projectService.assertCanContribute(actor, data.projectId);
    await this._assertLinksBelongToProject(data.projectId, data);

    const bug = await this.bugRepo.create({
      projectId: data.projectId,
      title: data.title,
      description: data.description,
      stepsToReproduce: data.stepsToReproduce ?? null,
      expectedBehavior: data.expectedBehavior ?? null,
      actualBehavior: data.actualBehavior ?? null,
      environment: data.environment ?? null,
      severity: data.severity,
      priority: data.priority,
      testCaseId: data.testCaseId ?? null,
      testRunId: data.testRunId ?? null,
      reportedById: actor.id,
      status: BugStatus.OPEN,
    });

    // First entry in the SLA "paused time" timeline — same pattern as
    // FeedbackService seeding feedback_status_history on creation.
    this.historyRepo
      .create({ bugId: bug.id, status: BugStatus.OPEN, enteredAt: bug.createdAt, actorId: actor.id })
      .catch((e) => console.error("[bug] history entry failed:", e.message));

    ActivityService.Instance.log(actor, {
      action: "bug.created",
      summary: `Reported bug "${bug.title}" in project "${project.name}"`,
      entityType: "bug",
      entityId: bug.id,
      metadata: { projectId: bug.projectId },
    });

    // Notify the project's own org admins + the project's members — this is
    // company-operational data, so superadmins (platform-wide oversight) are
    // deliberately excluded. The reporter is excluded too; they already know.
    Promise.all([
      project.organizationId
        ? this.authRepo.findByRoleAndOrg(UserRole.ADMIN, project.organizationId)
        : Promise.resolve([]),
      this.authRepo.findUserById(actor.id),
      this.memberRepo.findMemberUsers(bug.projectId),
    ])
      .then(([orgAdmins, reporter, members]) => {
        const recipients = [
          ...new Map(
            [...orgAdmins, ...members]
              .filter((u) => u.id !== actor.id)
              .map((u) => [u.id, u])
          ).values(),
        ];
        if (recipients.length) {
          const reportedByName = reporter
            ? [reporter.firstName, reporter.lastName].filter(Boolean).join(" ")
            : "A user";
          this.notificationService.notifyNewBug(recipients, {
            bugId: bug.id,
            projectId: bug.projectId,
            title: bug.title,
            reportedByName,
            organizationId: project.organizationId,
          });
        }
      })
      .catch((e) => console.error("[bug] new-bug notify failed:", e.message));

    return this.bugRepo.findById(bug.id);
  }

  // An assignee must be someone on this project — picking a stranger would
  // create work nobody on the team can actually see assigned to them.
  //
  // The rule is about the ASSIGNEE, not the person assigning: a holder of
  // project.manageall acts as team lead on every project in their organisation
  // (ProjectService.getProjectRole) without a membership row, so they are on this
  // one too. Only the actor's permissions are at hand here, so that covers taking
  // a bug on themselves; anyone else has to be a member. (The actor has already
  // been checked against this project's organisation by getAccessible.)
  async _assertAssigneeBelongsToProject(projectId, userId, actor) {
    if (can(actor, "project.manageall") && userId === actor.id) return;
    const role = await this.memberRepo.getRole(projectId, userId);
    if (!role) {
      throw new AppError("The assignee must be a member of this project.", 422);
    }
  }

  async manageBug(actor, id, data) {
    const bug = await this.getAccessible(actor, id);
    await this.projectService.assertCanContribute(actor, bug.projectId);

    // Whoever reported a bug may fix a mistake in the report and, unless the
    // organisation has switched it off (Roles & access), move its status
    // (verify or close it, reopen it, …), whatever their role on the project.
    // They still have to be taking part in it (assertCanContribute above), so
    // a read-only viewer can't. The rest of triage (severity, priority,
    // assignee, fix order) is for the project's team lead only: severity and
    // priority drive the SLA targets, so a reporter must not be able to relax
    // their own. A request that mixes both is treated as triage (all-or-nothing).
    const touchesTriage = TRIAGE_FIELDS.some((f) => data[f] !== undefined);
    const isReporter = bug.reportedById === actor.id;
    const reporterMay =
      isReporter &&
      !touchesTriage &&
      (data.status === undefined || (await this.accessSettings.reportersCanChangeStatus(actor.organizationId)));
    if (!reporterMay) {
      await this.projectService.assertCanManageProject(actor, bug.projectId);
    }
    // Judged on the status the bug has NOW, and for everyone — admins and the
    // team lead included, since the lock protects the record, not a permission.
    if (CONTENT_FIELDS.some((f) => data[f] !== undefined)) {
      assertReportEditable(bug);
    }
    if (data.testCaseId) {
      await this._assertLinksBelongToProject(bug.projectId, { testCaseId: data.testCaseId });
    }
    // Resending the assignee the bug already has (the Manage dialog echoes every
    // field back) is no new assignment — it must not re-judge someone who has
    // since left the project, or nobody else could triage the bug.
    if (data.assignedToId && data.assignedToId !== bug.assignedToId) {
      await this._assertAssigneeBelongsToProject(bug.projectId, data.assignedToId, actor);
    }

    if (data.status !== undefined) assertValidStatusTransition(bug.status, data.status, bug.pausedFrom);

    return this._applyUpdate(actor, bug, data);
  }

  // Fixing a report that landed in the wrong project (typically one filed from the
  // Chrome extension with the wrong project picked): re-files the bug under
  // `projectId`. The actor must manage BOTH projects, the one it leaves and the one
  // it joins, and both must be in their organisation (getProject), so a bug can
  // never be moved out of the company that owns it.
  //
  // Only what depended on the old project changes (BugRepository.moveToProject);
  // the report, its status and history, comments and attachments go with it. The
  // assignee has to be on the new project: they stay if they already are, otherwise
  // `assignedToId` names a replacement, or the bug is left unassigned.
  async moveBug(actor, id, { projectId, assignedToId }) {
    const bug = await this.getAccessible(actor, id);
    if (bug.projectId === projectId) {
      throw new AppError("This bug is already in that project.", 422);
    }
    await this.projectService.assertCanManageProject(actor, bug.projectId);
    const source = await this.projectService.getProject(actor, bug.projectId);

    const target = await this.projectService.getProject(actor, projectId);
    if (!(await this.projectService.canManageProject(actor, projectId))) {
      throw new AppError(
        `You can only move a bug to a project you manage, and you don't manage "${target.name}".`,
        403
      );
    }

    let nextAssigneeId = null;
    if (assignedToId !== undefined) {
      if (assignedToId) await this._assertAssigneeBelongsToProject(projectId, assignedToId, actor);
      nextAssigneeId = assignedToId;
    } else if (bug.assignedToId && (await this.memberRepo.getRole(projectId, bug.assignedToId))) {
      nextAssigneeId = bug.assignedToId;
    }
    // Same rule as _applyUpdate: work in progress can't be tracked against nobody.
    if (bug.status === BugStatus.IN_PROGRESS && !nextAssigneeId) {
      throw new AppError(
        `This bug is In Progress and its assignee isn't on "${target.name}". Pick someone from that project to take it over.`,
        422
      );
    }

    const moved = await this.bugRepo.moveToProject(bug.id, { projectId, assignedToId: nextAssigneeId });

    // Notifications already sent about this bug still point at the project it left.
    this.notificationService
      .repointItem("bug", bug.id, bug.projectId, projectId)
      .catch((e) => console.error("[bug] move: repointing notifications failed:", e.message));

    ActivityService.Instance.log(actor, {
      action: "bug.moved",
      summary: `Moved bug "${bug.title}" from project "${source.name}" to project "${target.name}"`,
      entityType: "bug",
      entityId: bug.id,
      metadata: { projectId, fromProjectId: bug.projectId },
    });

    // The new project's team has never heard of this bug, so it arrives like a new
    // one: org admins and members, minus whoever moved it. Whoever now holds it is
    // told that instead of this.
    const newAssigneeId = nextAssigneeId && nextAssigneeId !== bug.assignedToId ? nextAssigneeId : null;
    Promise.all([
      target.organizationId
        ? this.authRepo.findByRoleAndOrg(UserRole.ADMIN, target.organizationId)
        : Promise.resolve([]),
      this.memberRepo.findMemberUsers(projectId),
      newAssigneeId && newAssigneeId !== actor.id
        ? this.authRepo.findUserById(newAssigneeId)
        : Promise.resolve(null),
    ])
      .then(([orgAdmins, members, assignee]) => {
        const recipients = [
          ...new Map(
            [...orgAdmins, ...members]
              .filter((u) => u.id !== actor.id && u.id !== assignee?.id)
              .map((u) => [u.id, u])
          ).values(),
        ];
        if (recipients.length) {
          const reporter = bug.reportedBy;
          this.notificationService.notifyNewBug(recipients, {
            bugId: bug.id,
            projectId,
            title: bug.title,
            reportedByName: reporter
              ? [reporter.firstName, reporter.lastName].filter(Boolean).join(" ")
              : "A user",
            organizationId: target.organizationId,
          });
        }
        if (assignee) {
          this.notificationService.notifyBugAssigned(assignee, { bugId: bug.id, projectId, title: bug.title });
        }
      })
      .catch((e) => console.error("[bug] move notify failed:", e.message));

    return moved;
  }

  // Assigns several bugs to one member in a single validated batch. Every bug
  // and its project membership are checked up front so the batch never stops
  // halfway through.
  //
  // Everything that is the same for the whole batch (the project, the assignee) is
  // fetched once, and the per-bug work runs a few at a time: a long selection used
  // to take one-bug-at-a-time round-trips and outlive the client's request timeout.
  async bulkAssign(actor, { ids, assignedToId }) {
    const uniqueIds = [...new Set(ids)];
    const bugs = await mapLimit(uniqueIds, BULK_CONCURRENCY, async (id) => {
      const bug = await this.bugRepo.findById(id);
      if (!bug || bug.deletedAt) throw new AppError("Bug not found", 404);
      return bug;
    });
    const projectIds = [...new Set(bugs.map((b) => b.projectId))];
    // Access to the project is the same for every bug in it, so check it once.
    const projects = new Map();
    for (const projectId of projectIds) {
      projects.set(projectId, await this.projectService.getProject(actor, projectId));
    }
    for (const projectId of projectIds) {
      await this.projectService.assertCanContribute(actor, projectId);
      await this.projectService.assertCanManageProject(actor, projectId);
    }
    const changingProjectIds = [
      ...new Set(bugs.filter((b) => b.assignedToId !== assignedToId).map((b) => b.projectId)),
    ];
    for (const projectId of changingProjectIds) {
      await this._assertAssigneeBelongsToProject(projectId, assignedToId, actor);
    }
    const changing = bugs.filter((b) => b.assignedToId !== assignedToId);
    const assignee =
      changing.length && assignedToId !== actor.id
        ? await this.authRepo.findUserById(assignedToId)
        : null;
    return mapLimit(bugs, BULK_CONCURRENCY, (bug) =>
      bug.assignedToId === assignedToId
        ? bug
        : this._applyUpdate(actor, bug, { assignedToId }, { project: projects.get(bug.projectId), assignee })
    );
  }

  // The assignee saying their work is done, from the reminder. Open to them
  // without leading the project: only on their own bug, and only to Fixed, which
  // hands it to the reporter to confirm.
  async submitForReview(actor, id) {
    const bug = await this.getAccessible(actor, id);
    await this.projectService.assertCanContribute(actor, bug.projectId);
    if (bug.assignedToId !== actor.id) {
      throw new AppError("Only the person this bug is assigned to can mark it Fixed here.", 403);
    }
    if (!AWAITING_FIX_STATUSES.has(bug.status)) {
      throw new AppError(`This bug is no longer waiting on you — it is now "${bug.status}".`, 409);
    }
    return this._applyUpdate(actor, bug, { status: BugStatus.FIXED });
  }

  // The reporter's verdict on a fix, from the review reminder. Open to a
  // reporter who doesn't lead the project: only from Fixed, and only to Closed
  // or Reopened. Apart from these two actions, status is manageBug's.
  async answerReview(actor, id, { approved, reason }) {
    const bug = await this.getAccessible(actor, id);
    await this.projectService.assertCanContribute(actor, bug.projectId);
    if (bug.reportedById !== actor.id) {
      throw new AppError("Only the person who reported this bug can answer its review.", 403);
    }
    if (bug.status !== BugStatus.FIXED) {
      throw new AppError(`This bug is no longer waiting for your review — it is now "${bug.status}".`, 409);
    }
    // The reason goes first: if it can't be saved, the bug isn't sent back
    // without the team being told why.
    if (!approved) await this.addComment(actor, id, `Not fixed: ${reason}`);
    return this._applyUpdate(actor, bug, {
      status: approved ? BugStatus.CLOSED : BugStatus.REOPENED,
    });
  }

  // Saves a change the caller has already been cleared to make, with everything
  // that goes with it: timestamps, history, activity log and notifications.
  //
  // `known` lets a batch hand over what it already fetched — `project` (the bug's
  // project) and `assignee` (the user being assigned) — so each bug doesn't look
  // them up again.
  async _applyUpdate(actor, bug, data, known = {}) {
    const patch = {};
    if (data.severity !== undefined) patch.severity = data.severity;
    if (data.priority !== undefined) patch.priority = data.priority;
    if (data.assignedToId !== undefined) patch.assignedToId = data.assignedToId;
    // Explicit fix order — null clears it. Duplicate numbers across bugs aren't
    // rejected; they just fall back to the normal sort as a tiebreak.
    if (data.fixOrder !== undefined) patch.fixOrder = data.fixOrder;
    for (const field of CONTENT_FIELDS) {
      if (data[field] !== undefined) patch[field] = data[field];
    }

    const previousStatus = bug.status;
    // Only a real move counts as a transition: the edit form resends the current
    // status with every triage change, and treating that as one would stamp a
    // first response, push closedAt forward and reset statusUpdatedAt.
    if (data.status !== undefined && data.status !== bug.status) {
      patch.status = data.status;
      patch.statusUpdatedAt = new Date();
      // Remember where a paused bug stood, and forget it once it resumes.
      if (data.status === BugStatus.PAUSED) patch.pausedFrom = bug.status;
      else if (bug.status === BugStatus.PAUSED) patch.pausedFrom = null;
      if (!bug.firstResponseAt) {
        patch.firstResponseAt = patch.statusUpdatedAt;
      }
      // A bug may skip ahead (e.g. Open → Closed), so every resolved stage
      // stamps resolvedAt — not just Fixed — or the SLA would never see it resolved.
      if (RESOLVED_BUG_STATUSES.has(data.status) && !bug.resolvedAt) {
        patch.resolvedAt = new Date();
      }
      if (data.status === BugStatus.CLOSED) {
        patch.closedAt = new Date();
      }
      if (data.status === BugStatus.REOPENED) {
        patch.resolvedAt = null;
        patch.closedAt = null;
      }
    }

    // Only when status or assignee is actually being touched — an edit that
    // changes neither (e.g. correcting severity) leaves a pre-existing gap alone.
    if (data.status !== undefined || data.assignedToId !== undefined) {
      assertBugHasAssignee(
        patch.status ?? bug.status,
        "assignedToId" in patch ? patch.assignedToId : bug.assignedToId
      );
    }

    const updated = await this.bugRepo.update(bug.id, patch);
    const project = known.project ?? (await this.projectService.getProject(actor, bug.projectId));

    // One history row per status entered — powers the SLA "paused time"
    // calculation and a timeline, same as FeedbackService.
    if (patch.status && patch.status !== bug.status) {
      this.historyRepo
        .create({ bugId: bug.id, status: patch.status, enteredAt: patch.statusUpdatedAt, actorId: actor.id })
        .catch((e) => console.error("[bug] history entry failed:", e.message));
    }

    ActivityService.Instance.log(actor, {
      action: "bug.updated",
      summary: `Updated bug "${bug.title}" in project "${project.name}"`,
      entityType: "bug",
      entityId: bug.id,
      metadata: { projectId: bug.projectId },
    });

    // Status changes fan out to the reporter + every project member (in-app +
    // email), excluding whoever made the change.
    if (data.status !== undefined && data.status !== previousStatus) {
      Promise.all([
        bug.reportedById ? this.authRepo.findUserById(bug.reportedById) : Promise.resolve(null),
        this.memberRepo.findMemberUsers(bug.projectId),
      ])
        .then(([reporter, members]) => {
          const pool = [...members];
          if (reporter) pool.push(reporter);
          const recipients = [
            ...new Map(pool.filter((u) => u.id !== actor.id).map((u) => [u.id, u])).values(),
          ];
          if (recipients.length) {
            this.notificationService.notifyBugStatusChanged(recipients, {
              bugId: bug.id,
              projectId: bug.projectId,
              title: bug.title,
              status: updated.status,
              reportedById: bug.reportedById,
              organizationId: project.organizationId,
            });
          }
        })
        .catch((e) => console.error("[bug] status notify failed:", e.message));
    }

    if (
      data.assignedToId !== undefined &&
      data.assignedToId &&
      data.assignedToId !== bug.assignedToId &&
      data.assignedToId !== actor.id
    ) {
      Promise.resolve(
        known.assignee?.id === data.assignedToId ? known.assignee : this.authRepo.findUserById(data.assignedToId)
      )
        .then((assignee) => {
          if (assignee) {
            this.notificationService.notifyBugAssigned(assignee, {
              bugId: bug.id,
              projectId: bug.projectId,
              title: bug.title,
            });
          }
        })
        .catch((e) => console.error("[bug] assign notify failed:", e.message));
    }

    return updated;
  }

  async deleteBug(actor, id) {
    const bug = await this.getAccessible(actor, id);
    await this.projectService.assertCanManageProject(actor, bug.projectId);
    await this._delete(actor, bug);
  }

  // The same rule as deleteBug, checked on every bug before any is removed: one
  // the actor may not delete (another project's, or already gone) stops the lot.
  async bulkDelete(actor, { ids }) {
    const bugs = [];
    for (const id of new Set(ids)) {
      bugs.push(await this.getAccessible(actor, id));
    }
    for (const projectId of new Set(bugs.map((b) => b.projectId))) {
      await this.projectService.assertCanManageProject(actor, projectId);
    }
    for (const bug of bugs) {
      await this._delete(actor, bug);
    }
  }

  // Removes a bug the caller has already been cleared to delete, and logs it.
  async _delete(actor, bug) {
    const project = await this.projectService.getProject(actor, bug.projectId);
    await this.bugRepo.softDelete(bug.id);
    ActivityService.Instance.log(actor, {
      action: "bug.deleted",
      summary: `Deleted bug "${bug.title}" in project "${project.name}"`,
      entityType: "bug",
      entityId: bug.id,
      metadata: { projectId: bug.projectId },
    });
  }

  async fetchComments(actor, id, params) {
    await this.getAccessible(actor, id);
    return this.commentRepo.fetchPaginated(id, params);
  }

  // A reply always threads under a root comment: replying to a reply resolves
  // to that reply's own parent, so there's never a third level to render.
  async _resolveParentId(bugId, parentId) {
    if (!parentId) return null;
    const parent = await this.commentRepo.findById(parentId);
    if (!parent || parent.bugId !== bugId) {
      throw new AppError("Comment not found", 404);
    }
    return parent.parentId ?? parent.id;
  }

  // Only an actual project member can be @mentioned (matches who could
  // plausibly see/act on the thread), and mentioning yourself is a no-op —
  // filtered out rather than rejected, since the client can't always know in
  // advance who's a member.
  async _resolveMentions(projectId, actorId, mentionedUserIds) {
    if (!mentionedUserIds || mentionedUserIds.length === 0) return [];
    const uniqueIds = [...new Set(mentionedUserIds)].filter((uid) => uid !== actorId);
    if (uniqueIds.length === 0) return [];
    const members = await this.memberRepo.findMemberUsers(projectId);
    const memberById = new Map(members.map((u) => [u.id, u]));
    return uniqueIds
      .filter((uid) => memberById.has(uid))
      .map((uid) => {
        const u = memberById.get(uid);
        return { userId: u.id, name: [u.firstName, u.lastName].filter(Boolean).join(" ") };
      });
  }

  async addComment(actor, id, body, parentId, mentionedUserIds) {
    const bug = await this.getAccessible(actor, id);
    await this.projectService.assertCanContribute(actor, bug.projectId);
    const resolvedParentId = await this._resolveParentId(id, parentId);
    const mentions = await this._resolveMentions(bug.projectId, actor.id, mentionedUserIds);

    // Firestore has no join — the author's display name is denormalized onto the doc.
    const commenter = await this.authRepo.findUserById(actor.id);
    const commenterName = commenter
      ? [commenter.firstName, commenter.lastName].filter(Boolean).join(" ")
      : null;

    const comment = await this.commentRepo.create({
      bugId: id,
      parentId: resolvedParentId,
      authorId: actor.id,
      authorName: commenterName,
      body,
      mentions,
    });

    // Firestore write and Postgres counter update aren't in one transaction (different
    // databases) — accepted eventual-consistency tradeoff, same as the notify call below.
    await this.bugRepo.incrementCommentCount(id);

    if (mentions.length) {
      Promise.all(mentions.map((m) => this.authRepo.findUserById(m.userId)))
        .then((users) => {
          for (const u of users) {
            if (!u) continue;
            this.notificationService.notifyBugMention(u, {
              bugId: bug.id,
              projectId: bug.projectId,
              title: bug.title,
              mentionerName: commenterName || "Someone",
            });
          }
        })
        .catch((e) => console.error("[bug] mention notify failed:", e.message));
    }

    if (bug.reportedById && bug.reportedById !== actor.id) {
      const mentionedUserIds = mentions.map((m) => m.userId);
      this.authRepo
        .findUserById(bug.reportedById)
        .then((reporter) => {
          if (reporter) {
            this.notificationService.notifyBugComment(reporter, {
              bugId: bug.id,
              projectId: bug.projectId,
              title: bug.title,
              commenterName: commenterName || "Someone",
              mentionedUserIds,
            });
          }
        })
        .catch((e) => console.error("[bug] comment notify failed:", e.message));
    }

    return comment;
  }

  async deleteComment(actor, id, commentId) {
    const bug = await this.getAccessible(actor, id);

    const comment = await this.commentRepo.findById(commentId);
    if (!comment || comment.deletedAt || comment.bugId !== id) {
      throw new AppError("Comment not found", 404);
    }
    if (
      comment.authorId !== actor.id &&
      !(await this.projectService.canManageProject(actor, bug.projectId))
    ) {
      throw new AppError("You can only delete your own comments", 403);
    }
    if (await this.commentRepo.hasReplies(commentId)) {
      throw new AppError("This comment has replies — delete those first", 422);
    }
    await this.commentRepo.softDelete(commentId);
    await this.bugRepo.decrementCommentCount(id);
  }

  // Editing is author-only — unlike delete, a moderator silently rewriting
  // someone else's words isn't the same kind of override as removing them.
  async editComment(actor, id, commentId, body) {
    await this.getAccessible(actor, id);
    const comment = await this.commentRepo.findById(commentId);
    if (!comment || comment.deletedAt || comment.bugId !== id) {
      throw new AppError("Comment not found", 404);
    }
    if (comment.authorId !== actor.id) {
      throw new AppError("You can only edit your own comments", 403);
    }
    await this.commentRepo.updateBody(commentId, body);
    return this.commentRepo.findById(commentId);
  }

  // reaction: "like" | "dislike" | null. Same access bar as posting a comment.
  async setCommentReaction(actor, id, commentId, reaction) {
    const bug = await this.getAccessible(actor, id);
    await this.projectService.assertCanContribute(actor, bug.projectId);
    const comment = await this.commentRepo.findById(commentId);
    if (!comment || comment.deletedAt || comment.bugId !== id) {
      throw new AppError("Comment not found", 404);
    }
    await this.commentRepo.setReaction(commentId, actor.id, reaction);
    return this.commentRepo.findById(commentId);
  }
}

module.exports = { BugService };
