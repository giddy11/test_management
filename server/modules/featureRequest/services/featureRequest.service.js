// modules/featureRequest/services/featureRequest.service.js
const { FeatureRequestRepository } = require("../repositories/featureRequest.repository");
const {
  FeatureRequestStatusHistoryRepository,
} = require("../repositories/featureRequestStatusHistory.repository");
const { FeatureRequestVoteRepository } = require("../repositories/featureRequestVote.repository");
const {
  FeatureRequestCommentRepository,
} = require("../repositories/featureRequestComment.repository");
const { AuthRepository } = require("../../auth/repositories/auth.repository");
const { ProjectService } = require("../../project/services/project.service");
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
const { UserRole, FeatureRequestStatus } = require("../../../config/constants");

// done/rejected both count as "resolved" for the SLA. Only Done is final:
// a Rejected request can be reopened (see assertValidStatusTransition).
const TERMINAL_FEATURE_REQUEST_STATUSES = new Set([
  FeatureRequestStatus.DONE,
  FeatureRequestStatus.REJECTED,
]);

// The workflow's stages in order. "rejected" isn't one of them: a request can be
// rejected from any open stage, so it has no place in the sequence.
const FEATURE_REQUEST_STAGES = [
  FeatureRequestStatus.NEW,
  FeatureRequestStatus.UNDER_REVIEW,
  FeatureRequestStatus.PLANNED,
  FeatureRequestStatus.IN_PROGRESS,
  FeatureRequestStatus.READY_FOR_REVIEW,
  FeatureRequestStatus.DONE,
];

const FEATURE_REQUEST_STATUS_LABELS = {
  [FeatureRequestStatus.NEW]: "New",
  [FeatureRequestStatus.UNDER_REVIEW]: "Under Review",
  [FeatureRequestStatus.PLANNED]: "Planned",
  [FeatureRequestStatus.IN_PROGRESS]: "In Progress",
  [FeatureRequestStatus.READY_FOR_REVIEW]: "Ready For Review",
  [FeatureRequestStatus.DONE]: "Done",
  [FeatureRequestStatus.REJECTED]: "Rejected",
  [FeatureRequestStatus.PAUSED]: "Paused",
};

// The stage a request stands at for what it may do. A Paused request stands where
// it was paused from, so putting it on hold neither blocks assigning someone to
// one that was already under review nor unlocks the write-up of one being built.
function stageOf(status, pausedFrom) {
  return status === FeatureRequestStatus.PAUSED ? pausedFrom ?? FeatureRequestStatus.NEW : status;
}

// A request can be put on hold from any stage that is still being worked: not once
// it is waiting on its submitter's review, and not when it is Done or Rejected.
// (Defined with AWAITING_WORK_STATUSES below.)
const isPausable = (status) => AWAITING_WORK_STATUSES.has(status);

// A request only moves forward — it can't return to an earlier stage, and Done
// is final. Skipping ahead is allowed, and so is rejecting from any open stage.
// The one way back is reopening a Rejected request: it can be moved to any open
// stage (so it can be assigned and worked), but not straight to Done — it has to
// be built first. Keeping the current status is always fine (e.g. to edit the
// response). Paused sits outside the sequence: entered from a stage still being
// worked, and left again for the stage it was paused from (`pausedFrom`) or later,
// or by rejecting it. Mirrored on the client in isFeatureRequestStatusSelectable
// (lib/enums.ts).
function assertValidStatusTransition(current, next, pausedFrom = null) {
  if (current === next) return;
  if (next === FeatureRequestStatus.PAUSED) {
    if (!isPausable(current)) {
      throw new AppError("Only a request that is still being worked on can be paused.", 422);
    }
    return;
  }
  if (current === FeatureRequestStatus.PAUSED) {
    const from = stageOf(current, pausedFrom);
    if (next === from || next === FeatureRequestStatus.REJECTED) return;
    if (FEATURE_REQUEST_STAGES.indexOf(next) < FEATURE_REQUEST_STAGES.indexOf(from)) {
      throw new AppError(
        `A paused request can only resume at "${FEATURE_REQUEST_STATUS_LABELS[from]}", where it was paused, or later.`,
        422
      );
    }
    return;
  }
  if (current === FeatureRequestStatus.REJECTED) {
    if (next === FeatureRequestStatus.DONE) {
      throw new AppError(
        "A rejected request has to be reopened and worked on first — it can't go straight to Done.",
        422
      );
    }
    return;
  }
  if (TERMINAL_FEATURE_REQUEST_STATUSES.has(current)) {
    throw new AppError(
      `This request is already ${FEATURE_REQUEST_STATUS_LABELS[current]} — its status can't change any more.`,
      422
    );
  }
  if (next === FeatureRequestStatus.REJECTED) return;
  if (FEATURE_REQUEST_STAGES.indexOf(next) < FEATURE_REQUEST_STAGES.indexOf(current)) {
    throw new AppError(
      `A feature request can't go back to an earlier status — it is already "${FEATURE_REQUEST_STATUS_LABELS[current]}".`,
      422
    );
  }
}

// Assigning someone only makes sense once the request is being acted on — not
// while it's still unreviewed "new", and not once it's been rejected. Clearing
// an assignee (assignedToId: null) is always allowed, regardless of status.
// Mirrored on the client in isFeatureRequestAssignable (lib/enums.ts).
function assertCanAssignFeatureRequest(status) {
  if (status === FeatureRequestStatus.REJECTED) {
    throw new AppError(
      "This request is Rejected. Reopen it — move it to Under Review or later — to assign someone.",
      422
    );
  }
  if (FEATURE_REQUEST_STAGES.indexOf(status) < FEATURE_REQUEST_STAGES.indexOf(FeatureRequestStatus.UNDER_REVIEW)) {
    throw new AppError(
      `Move the request to ${FEATURE_REQUEST_STATUS_LABELS[FeatureRequestStatus.UNDER_REVIEW]} or later before assigning someone.`,
      422
    );
  }
}

// Work can't be tracked against nobody — a request being reviewed, built, or
// ready for someone to review must have someone on it. Checked against the
// status and assignee the request will end up with, so either field alone can
// create (or fix) the gap. Mirrored on the client in
// isFeatureRequestAssigneeRequired (lib/enums.ts).
const ASSIGNEE_REQUIRED_STATUSES = new Set([
  FeatureRequestStatus.UNDER_REVIEW,
  FeatureRequestStatus.IN_PROGRESS,
  FeatureRequestStatus.READY_FOR_REVIEW,
]);

function assertFeatureRequestHasAssignee(status, assignedToId) {
  if (ASSIGNEE_REQUIRED_STATUSES.has(status) && !assignedToId) {
    throw new AppError(
      `A request can't be ${FEATURE_REQUEST_STATUS_LABELS[status]} without an assignee — pick someone first.`,
      422
    );
  }
}

// PATCH /feature-requests/:id fields that need manage rights vs. ones the
// submitter may also change on their own request: the write-up, and the
// request's status. Mirrors TRIAGE_FIELDS/CONTENT_FIELDS in bug.service.js.
const TRIAGE_FIELDS = ["adminResponse", "assignedToId", "priority"];
const CONTENT_FIELDS = ["title", "description", "category", "module", "referenceLinks"];

// The write-up (title, description, category, module, reference links) can
// only be corrected before work on it starts. Once a request is In Progress —
// or past it: Ready For Review, Done, Rejected — it's a record of what the
// team is building or decided, and rewriting it underneath them would make
// their work read as something it wasn't. Status/response/assignee still move
// freely; only the write-up locks. Mirrored on the client in
// isFeatureRequestEditable (lib/enums.ts).
// Still the assignee's to work on.
const AWAITING_WORK_STATUSES = new Set([
  FeatureRequestStatus.NEW,
  FeatureRequestStatus.UNDER_REVIEW,
  FeatureRequestStatus.PLANNED,
  FeatureRequestStatus.IN_PROGRESS,
]);

const LOCKED_FEATURE_REQUEST_CONTENT_STATUSES = new Set([
  FeatureRequestStatus.IN_PROGRESS,
  FeatureRequestStatus.READY_FOR_REVIEW,
  FeatureRequestStatus.DONE,
  FeatureRequestStatus.REJECTED,
]);

function assertFeatureRequestContentEditable(fr) {
  const stage = stageOf(fr.status, fr.pausedFrom);
  if (LOCKED_FEATURE_REQUEST_CONTENT_STATUSES.has(stage)) {
    const was =
      fr.status === FeatureRequestStatus.PAUSED
        ? `Paused (it was ${FEATURE_REQUEST_STATUS_LABELS[stage]})`
        : FEATURE_REQUEST_STATUS_LABELS[stage];
    throw new AppError(
      `This request is ${was}, so it can no longer be edited. It can only be edited while New, Under Review, or Planned.`,
      422
    );
  }
}

class FeatureRequestService {
  static Instance = new FeatureRequestService();

  constructor(
    frRepo = FeatureRequestRepository.Instance,
    voteRepo = FeatureRequestVoteRepository.Instance,
    commentRepo = FeatureRequestCommentRepository.Instance,
    authRepo = AuthRepository.Instance,
    notificationService = NotificationService.Instance,
    projectService = ProjectService.Instance,
    memberRepo = ProjectMemberRepository.Instance,
    historyRepo = FeatureRequestStatusHistoryRepository.Instance,
    accessSettings = AccessSettingsService.Instance
  ) {
    this.frRepo = frRepo;
    this.voteRepo = voteRepo;
    this.commentRepo = commentRepo;
    this.authRepo = authRepo;
    this.notificationService = notificationService;
    this.projectService = projectService;
    this.memberRepo = memberRepo;
    this.historyRepo = historyRepo;
    this.accessSettings = accessSettings;
  }

  // Fetches the request, 404s if missing/deleted, then checks project access —
  // same "check access via parent" pattern as TestSuiteService.getTestSuite.
  async getAccessible(actor, id) {
    const fr = await this.frRepo.findById(id);
    if (!fr || fr.deletedAt) throw new AppError("Feature request not found", 404);
    await this.projectService.getProject(actor, fr.projectId);
    return fr;
  }

  // Annotates a page of requests with the current actor's vote state. commentCount
  // is a denormalized column on the row itself (comments live in Firestore).
  async annotate(actor, requests) {
    if (requests.length === 0) return [];
    const ids = requests.map((r) => r.id);
    const votedSet = await this.voteRepo.votedSetForUser(ids, actor.id);
    return requests.map((r) => ({
      request: r,
      extra: {
        hasVoted: votedSet.has(r.id),
        commentCount: r.commentCount ?? 0,
      },
    }));
  }

  async fetchFeatureRequests(actor, params) {
    await this.projectService.getProject(actor, params.projectId);
    const { data, meta } = await this.frRepo.fetchPaginated(params);
    const annotated = await this.annotate(actor, data);
    return { data: annotated, meta };
  }

  async getFeatureRequest(actor, id) {
    const fr = await this.getAccessible(actor, id);
    const [{ extra }] = await this.annotate(actor, [fr]);
    return { request: fr, extra };
  }

  // Same as getFeatureRequest but resolves via the human-readable reference
  // code (e.g. "FR-014") instead of the uuid — backs the /by-code deep link
  // used by the "share link" button on the feature request detail page.
  async getFeatureRequestByCode(actor, code) {
    const requestNumber = parseReferenceCode("FR", code);
    if (requestNumber == null) throw new AppError("Feature request not found", 404);
    const fr = await this.frRepo.findByNumber(requestNumber);
    if (!fr || fr.deletedAt) throw new AppError("Feature request not found", 404);
    await this.projectService.getProject(actor, fr.projectId);
    const [{ extra }] = await this.annotate(actor, [fr]);
    return { request: fr, extra };
  }

  // Every status the request has entered, oldest first.
  async getStatusTimeline(actor, id) {
    await this.getAccessible(actor, id);
    return this.historyRepo.findByFeatureRequest(id);
  }

  async createFeatureRequest(actor, data) {
    const project = await this.projectService.getProject(actor, data.projectId);
    await this.projectService.assertCanContribute(actor, data.projectId);

    const fr = await this.frRepo.create({
      projectId: data.projectId,
      title: data.title,
      description: data.description,
      category: data.category ?? null,
      module: data.module ?? null,
      referenceLinks: data.referenceLinks ?? null,
      status: FeatureRequestStatus.NEW,
      submittedById: actor.id,
    });

    // First entry in the SLA "paused time" timeline — same pattern as
    // FeedbackService seeding feedback_status_history on creation.
    this.historyRepo
      .create({
        featureRequestId: fr.id,
        status: FeatureRequestStatus.NEW,
        enteredAt: fr.createdAt,
        actorId: actor.id,
      })
      .catch((e) => console.error("[featureRequest] history entry failed:", e.message));

    ActivityService.Instance.log(actor, {
      action: "feature_request.created",
      summary: `Submitted feature request "${fr.title}" in project "${project.name}"`,
      entityType: "feature_request",
      entityId: fr.id,
      metadata: { projectId: fr.projectId },
    });

    // Notify the project's own org admins + the project's members — this is
    // company-operational data, so superadmins (platform-wide oversight) are
    // deliberately excluded. The submitter gets nothing — no in-app, no email —
    // they know what they just submitted.
    Promise.all([
      project.organizationId
        ? this.authRepo.findByRoleAndOrg(UserRole.ADMIN, project.organizationId)
        : Promise.resolve([]),
      this.authRepo.findUserById(actor.id),
      this.memberRepo.findMemberUsers(fr.projectId),
    ])
      .then(([orgAdmins, submitter, members]) => {
        const recipients = [
          ...new Map(
            [...orgAdmins, ...members]
              .filter((u) => u.id !== actor.id)
              .map((u) => [u.id, u])
          ).values(),
        ];
        if (recipients.length) {
          const submittedByName = submitter
            ? [submitter.firstName, submitter.lastName].filter(Boolean).join(" ")
            : "A user";
          this.notificationService.notifyNewFeatureRequest(recipients, {
            requestId: fr.id,
            projectId: fr.projectId,
            title: fr.title,
            submittedByName,
            organizationId: project.organizationId,
          });
        }
      })
      .catch((e) => console.error("[featureRequest] new-request notify failed:", e.message));

    return fr;
  }

  // An assignee must be someone on this project — picking a stranger would
  // create work nobody on the team can actually see assigned to them.
  //
  // The rule is about the ASSIGNEE, not the person assigning: a holder of
  // project.manageall acts as team lead on every project in their organisation
  // (ProjectService.getProjectRole) without a membership row, so they are on this
  // one too. Only the actor's permissions are at hand here, so that covers taking
  // a request on themselves; anyone else has to be a member. Same rule as
  // BugService._assertAssigneeBelongsToProject.
  async _assertAssigneeBelongsToProject(projectId, userId, actor) {
    if (can(actor, "project.manageall") && userId === actor.id) return;
    const role = await this.memberRepo.getRole(projectId, userId);
    if (!role) {
      throw new AppError("The assignee must be a member of this project.", 422);
    }
  }

  async updateStatus(actor, id, data) {
    const fr = await this.getAccessible(actor, id);
    await this.projectService.assertCanContribute(actor, fr.projectId);

    // Whoever submitted a request may correct the write-up and, unless the
    // organisation has switched it off (Roles & access), move its status,
    // whatever their role on the project. They still have to be taking part in
    // it (assertCanContribute above), so a read-only viewer can't. The rest of
    // triage (the team's response, assignee, priority) is for the project's
    // team lead only. A request that mixes both is treated as triage
    // (all-or-nothing).
    const touchesTriage = TRIAGE_FIELDS.some((f) => data[f] !== undefined);
    const isSubmitter = fr.submittedById === actor.id;
    const submitterMay =
      isSubmitter &&
      !touchesTriage &&
      (data.status === undefined || (await this.accessSettings.reportersCanChangeStatus(actor.organizationId)));
    if (!submitterMay) {
      await this.projectService.assertCanManageProject(actor, fr.projectId);
    }
    // Judged on the status the request has NOW, and for everyone — admins and
    // the team lead included, since the lock protects the record, not a permission.
    if (CONTENT_FIELDS.some((f) => data[f] !== undefined)) {
      assertFeatureRequestContentEditable(fr);
    }
    if (data.status !== undefined) assertValidStatusTransition(fr.status, data.status, fr.pausedFrom);

    return this._applyUpdate(actor, fr, data);
  }

  // Fixing a request that was submitted to the wrong project (typically from the
  // Chrome extension with the wrong project picked): re-files it under `projectId`.
  // Same rules as BugService.moveBug: the actor must manage BOTH projects, both must
  // be in their organisation, only what depended on the old project changes
  // (FeatureRequestRepository.moveToProject), and the assignee has to be on the new
  // project — they stay if they are, otherwise `assignedToId` names a replacement or
  // the request is left unassigned.
  async moveFeatureRequest(actor, id, { projectId, assignedToId }) {
    const fr = await this.getAccessible(actor, id);
    if (fr.projectId === projectId) {
      throw new AppError("This feature request is already in that project.", 422);
    }
    await this.projectService.assertCanManageProject(actor, fr.projectId);
    const source = await this.projectService.getProject(actor, fr.projectId);

    const target = await this.projectService.getProject(actor, projectId);
    if (!(await this.projectService.canManageProject(actor, projectId))) {
      throw new AppError(
        `You can only move a feature request to a project you manage, and you don't manage "${target.name}".`,
        403
      );
    }

    let nextAssigneeId = null;
    if (assignedToId !== undefined) {
      if (assignedToId) {
        // Not while New or Rejected: nobody is assigned then (assertCanAssignFeatureRequest).
        assertCanAssignFeatureRequest(stageOf(fr.status, fr.pausedFrom));
        await this._assertAssigneeBelongsToProject(projectId, assignedToId, actor);
      }
      nextAssigneeId = assignedToId;
    } else if (fr.assignedToId && (await this.memberRepo.getRole(projectId, fr.assignedToId))) {
      nextAssigneeId = fr.assignedToId;
    }
    // Same rule as _applyUpdate: a request being reviewed or built can't be tracked
    // against nobody.
    if (ASSIGNEE_REQUIRED_STATUSES.has(fr.status) && !nextAssigneeId) {
      throw new AppError(
        `This request is ${FEATURE_REQUEST_STATUS_LABELS[fr.status]} and its assignee isn't on "${target.name}". Pick someone from that project to take it over.`,
        422
      );
    }

    const moved = await this.frRepo.moveToProject(fr.id, { projectId, assignedToId: nextAssigneeId });

    // Notifications already sent about this request still point at the project it left.
    this.notificationService
      .repointItem("feature_request", fr.id, fr.projectId, projectId)
      .catch((e) => console.error("[featureRequest] move: repointing notifications failed:", e.message));

    ActivityService.Instance.log(actor, {
      action: "feature_request.moved",
      summary: `Moved feature request "${fr.title}" from project "${source.name}" to project "${target.name}"`,
      entityType: "feature_request",
      entityId: fr.id,
      metadata: { projectId, fromProjectId: fr.projectId },
    });

    // The new project's team has never heard of it, so it arrives like a new request:
    // org admins and members, minus whoever moved it. Whoever now holds it is told
    // that instead of this.
    const newAssigneeId = nextAssigneeId && nextAssigneeId !== fr.assignedToId ? nextAssigneeId : null;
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
          const submitter = fr.submittedBy;
          this.notificationService.notifyNewFeatureRequest(recipients, {
            requestId: fr.id,
            projectId,
            title: fr.title,
            submittedByName: submitter
              ? [submitter.firstName, submitter.lastName].filter(Boolean).join(" ")
              : "A user",
            organizationId: target.organizationId,
          });
        }
        if (assignee) {
          this.notificationService.notifyFeatureRequestAssigned(assignee, {
            requestId: fr.id,
            projectId,
            title: fr.title,
          });
        }
      })
      .catch((e) => console.error("[featureRequest] move notify failed:", e.message));

    return moved;
  }

  // Assigns several feature requests to one member in a single validated batch.
  // Unreviewed ("new") requests advance automatically to "under_review" so they
  // enter active triage cleanly; rejected requests must be reopened first.
  //
  // Everything that is the same for the whole batch (the project, the assignee,
  // the "is this person on the project" check) is done once, and the per-request
  // work runs a few at a time: a long selection used to take one-request-at-a-time
  // round-trips and outlive the client's request timeout.
  async bulkAssign(actor, { ids, assignedToId }) {
    const uniqueIds = [...new Set(ids)];
    const requests = await mapLimit(uniqueIds, BULK_CONCURRENCY, async (id) => {
      const fr = await this.frRepo.findById(id);
      if (!fr || fr.deletedAt) throw new AppError("Feature request not found", 404);
      return fr;
    });
    const projectIds = [...new Set(requests.map((r) => r.projectId))];
    // Access to the project is the same for every request in it, so check it once.
    const projects = new Map();
    for (const projectId of projectIds) {
      projects.set(projectId, await this.projectService.getProject(actor, projectId));
    }
    for (const projectId of projectIds) {
      await this.projectService.assertCanContribute(actor, projectId);
      await this.projectService.assertCanManageProject(actor, projectId);
    }
    for (const fr of requests) {
      if (fr.assignedToId !== assignedToId && fr.status === FeatureRequestStatus.REJECTED) {
        throw new AppError(
          "Rejected feature requests must be reopened before assigning someone.",
          422
        );
      }
    }
    const changingProjectIds = [
      ...new Set(requests.filter((r) => r.assignedToId !== assignedToId).map((r) => r.projectId)),
    ];
    for (const projectId of changingProjectIds) {
      await this._assertAssigneeBelongsToProject(projectId, assignedToId, actor);
    }
    const changing = requests.filter((r) => r.assignedToId !== assignedToId);
    const assignee =
      changing.length && assignedToId !== actor.id
        ? await this.authRepo.findUserById(assignedToId)
        : null;
    const results = await mapLimit(requests, BULK_CONCURRENCY, (fr) => {
      if (fr.assignedToId === assignedToId) return fr;
      const payload =
        fr.status === FeatureRequestStatus.NEW
          ? { status: FeatureRequestStatus.UNDER_REVIEW, assignedToId }
          : { assignedToId };
      // The assignee was already checked against the project above.
      return this._applyUpdate(actor, fr, payload, {
        project: projects.get(fr.projectId),
        assignee,
        assigneeChecked: true,
      });
    });
    return this.annotate(actor, results);
  }

  // The assignee saying their work is done, from the reminder. Open to them
  // without leading the project: only on their own request, and only to Ready
  // For Review, which hands it to the submitter to confirm.
  async submitForReview(actor, id) {
    const fr = await this.getAccessible(actor, id);
    await this.projectService.assertCanContribute(actor, fr.projectId);
    if (fr.assignedToId !== actor.id) {
      throw new AppError("Only the person this request is assigned to can mark it Ready For Review here.", 403);
    }
    if (!AWAITING_WORK_STATUSES.has(fr.status)) {
      throw new AppError(
        `This request is no longer waiting on you — it is now "${FEATURE_REQUEST_STATUS_LABELS[fr.status]}".`,
        409
      );
    }
    return this._applyUpdate(actor, fr, { status: FeatureRequestStatus.READY_FOR_REVIEW });
  }

  // The submitter's verdict, from the review reminder. Open to a submitter who
  // doesn't lead the project: only from Ready For Review, and only to Done or
  // back to In Progress. That step back is the single exception to the
  // forward-only rule in assertValidStatusTransition.
  async answerReview(actor, id, { approved, reason }) {
    const fr = await this.getAccessible(actor, id);
    await this.projectService.assertCanContribute(actor, fr.projectId);
    if (fr.submittedById !== actor.id) {
      throw new AppError("Only the person who submitted this request can answer its review.", 403);
    }
    if (fr.status !== FeatureRequestStatus.READY_FOR_REVIEW) {
      throw new AppError(
        `This request is no longer waiting for your review — it is now "${FEATURE_REQUEST_STATUS_LABELS[fr.status]}".`,
        409
      );
    }
    const status = approved ? FeatureRequestStatus.DONE : FeatureRequestStatus.IN_PROGRESS;
    // Checked before the comment, so a refused change leaves nothing behind.
    assertFeatureRequestHasAssignee(status, fr.assignedToId);
    if (!approved) await this.addComment(actor, id, `Not done yet: ${reason}`);
    return this._applyUpdate(actor, fr, { status });
  }

  // Saves a change the caller has already been cleared to make, with everything
  // that goes with it: timestamps, history, activity log and notifications.
  //
  // `known` lets a batch hand over what it already fetched or checked — `project`
  // (the request's project), `assignee` (the user being assigned) and
  // `assigneeChecked` (they are already confirmed to be on the project) — so each
  // request doesn't repeat that work.
  async _applyUpdate(actor, fr, data, known = {}) {
    const patch = {};
    for (const field of CONTENT_FIELDS) {
      if (data[field] !== undefined) patch[field] = data[field];
    }
    // Only a real move counts as a transition — resending the current status
    // alongside a reply must not stamp a first response or reset statusUpdatedAt.
    const statusChanged = data.status !== undefined && data.status !== fr.status;
    // The status dialog resends the stored reply too; only new wording is news.
    const replyChanged = Boolean(data.adminResponse?.trim()) && data.adminResponse !== fr.adminResponse;
    if (statusChanged) {
      patch.status = data.status;
      patch.statusUpdatedAt = new Date();
      // Remember where a paused request stood, and forget it once it resumes.
      if (data.status === FeatureRequestStatus.PAUSED) patch.pausedFrom = fr.status;
      else if (fr.status === FeatureRequestStatus.PAUSED) patch.pausedFrom = null;
      // Reopening a Rejected request puts it back in play, so it stops counting
      // as resolved (same as a Reopened bug) until it reaches Done or Rejected again.
      if (fr.status === FeatureRequestStatus.REJECTED) {
        patch.resolvedAt = null;
        patch.closedAt = null;
      }
      // done/rejected are both terminal — there's no separate "closed" step,
      // so resolvedAt and closedAt are set together.
      if (TERMINAL_FEATURE_REQUEST_STATUSES.has(data.status) && !fr.resolvedAt) {
        patch.resolvedAt = patch.statusUpdatedAt;
        patch.closedAt = patch.statusUpdatedAt;
      }
    }
    if (data.adminResponse !== undefined) patch.adminResponse = data.adminResponse;
    // The first response is the first status move or the first written staff
    // reply — an admin answering a request while leaving it "new" has responded.
    const staffReplied = typeof data.adminResponse === "string" && data.adminResponse.trim() !== "";
    if ((statusChanged || staffReplied) && !fr.firstResponseAt) {
      patch.firstResponseAt = patch.statusUpdatedAt ?? new Date();
    }
    // Resending the already-stored assignee unchanged (e.g. a dialog echoing
    // back all form fields while rejecting the request or updating its reply)
    // is a no-op, not a new assignment.
    const assigneeChanged =
      data.assignedToId !== undefined && data.assignedToId !== (fr.assignedToId ?? null);
    if (assigneeChanged) {
      if (data.assignedToId) {
        assertCanAssignFeatureRequest(
          stageOf(patch.status ?? fr.status, "pausedFrom" in patch ? patch.pausedFrom : fr.pausedFrom)
        );
        if (!known.assigneeChecked) {
          await this._assertAssigneeBelongsToProject(fr.projectId, data.assignedToId, actor);
        }
      }
      patch.assignedToId = data.assignedToId;
    }
    // Explicit work order — null clears it. Duplicate numbers across requests
    // aren't rejected; they just fall back to the normal sort as a tiebreak.
    if (data.priority !== undefined) patch.priority = data.priority;

    // Only when status or assignee is actually being touched — an edit that
    // changes neither (e.g. just a reply) leaves a pre-existing gap alone.
    if (data.status !== undefined || assigneeChanged) {
      assertFeatureRequestHasAssignee(
        patch.status ?? fr.status,
        assigneeChanged ? patch.assignedToId : fr.assignedToId
      );
    }

    const updated = await this.frRepo.update(fr.id, patch);
    const project = known.project ?? (await this.projectService.getProject(actor, fr.projectId));

    // One history row per status entered — powers the SLA "paused time"
    // calculation and a timeline, same as FeedbackService.
    if (patch.status && patch.status !== fr.status) {
      this.historyRepo
        .create({
          featureRequestId: fr.id,
          status: patch.status,
          enteredAt: patch.statusUpdatedAt,
          actorId: actor.id,
        })
        .catch((e) => console.error("[featureRequest] history entry failed:", e.message));
    }

    ActivityService.Instance.log(actor, {
      action: "feature_request.status_updated",
      summary: `Updated feature request "${fr.title}" to ${updated.status} in project "${project.name}"`,
      entityType: "feature_request",
      entityId: fr.id,
      metadata: { projectId: fr.projectId },
    });

    // Status changes and new replies fan out to the submitter + every project
    // member (in-app + email), excluding whoever made the change. A save that
    // moves neither (assignee, priority) stays quiet here.
    if (statusChanged || replyChanged) {
      Promise.all([
        fr.submittedById ? this.authRepo.findUserById(fr.submittedById) : Promise.resolve(null),
        this.memberRepo.findMemberUsers(fr.projectId),
      ])
        .then(([submitter, members]) => {
          const pool = [...members];
          if (submitter) pool.push(submitter);
          const recipients = [
            ...new Map(pool.filter((u) => u.id !== actor.id).map((u) => [u.id, u])).values(),
          ];
          if (recipients.length) {
            this.notificationService.notifyFeatureRequestStatusChanged(recipients, {
              requestId: fr.id,
              projectId: fr.projectId,
              title: fr.title,
              status: updated.status,
              statusChanged,
              adminResponse: updated.adminResponse,
              submittedById: fr.submittedById,
              organizationId: project.organizationId,
            });
          }
        })
        .catch((e) => console.error("[featureRequest] status notify failed:", e.message));
    }

    if (
      data.assignedToId !== undefined &&
      data.assignedToId &&
      data.assignedToId !== fr.assignedToId &&
      data.assignedToId !== actor.id
    ) {
      Promise.resolve(
        known.assignee?.id === data.assignedToId ? known.assignee : this.authRepo.findUserById(data.assignedToId)
      )
        .then((assignee) => {
          if (assignee) {
            this.notificationService.notifyFeatureRequestAssigned(assignee, {
              requestId: fr.id,
              projectId: fr.projectId,
              title: fr.title,
            });
          }
        })
        .catch((e) => console.error("[featureRequest] assign notify failed:", e.message));
    }

    return updated;
  }

  async deleteFeatureRequest(actor, id) {
    const fr = await this.getAccessible(actor, id);
    await this.projectService.assertCanManageProject(actor, fr.projectId);
    await this._delete(actor, fr);
  }

  // The same rule as deleteFeatureRequest, checked on every request before any
  // is removed: one the actor may not delete stops the lot.
  async bulkDelete(actor, { ids }) {
    const requests = [];
    for (const id of new Set(ids)) {
      requests.push(await this.getAccessible(actor, id));
    }
    for (const projectId of new Set(requests.map((r) => r.projectId))) {
      await this.projectService.assertCanManageProject(actor, projectId);
    }
    for (const fr of requests) {
      await this._delete(actor, fr);
    }
  }

  // Removes a request the caller has already been cleared to delete, and logs it.
  async _delete(actor, fr) {
    const project = await this.projectService.getProject(actor, fr.projectId);
    await this.frRepo.softDelete(fr.id);
    ActivityService.Instance.log(actor, {
      action: "feature_request.deleted",
      summary: `Deleted feature request "${fr.title}" in project "${project.name}"`,
      entityType: "feature_request",
      entityId: fr.id,
      metadata: { projectId: fr.projectId },
    });
  }

  async toggleVote(actor, id) {
    const fr = await this.getAccessible(actor, id);
    await this.projectService.assertCanContribute(actor, fr.projectId);
    return this.voteRepo.toggle(id, actor.id);
  }

  async fetchComments(actor, id, params) {
    await this.getAccessible(actor, id);
    return this.commentRepo.fetchPaginated(id, params);
  }

  // A reply always threads under a root comment: replying to a reply resolves
  // to that reply's own parent, so there's never a third level to render.
  async _resolveParentId(featureRequestId, parentId) {
    if (!parentId) return null;
    const parent = await this.commentRepo.findById(parentId);
    if (!parent || parent.featureRequestId !== featureRequestId) {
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
    const fr = await this.getAccessible(actor, id);
    await this.projectService.assertCanContribute(actor, fr.projectId);
    const resolvedParentId = await this._resolveParentId(id, parentId);
    const mentions = await this._resolveMentions(fr.projectId, actor.id, mentionedUserIds);

    // Firestore has no join — the author's display name is denormalized onto the doc.
    const commenter = await this.authRepo.findUserById(actor.id);
    const commenterName = commenter
      ? [commenter.firstName, commenter.lastName].filter(Boolean).join(" ")
      : null;

    const comment = await this.commentRepo.create({
      featureRequestId: id,
      parentId: resolvedParentId,
      authorId: actor.id,
      authorName: commenterName,
      body,
      mentions,
    });

    // Firestore write and Postgres counter update aren't in one transaction (different
    // databases) — accepted eventual-consistency tradeoff, same as the notify calls below.
    await this.frRepo.incrementCommentCount(id);

    if (mentions.length) {
      Promise.all(mentions.map((m) => this.authRepo.findUserById(m.userId)))
        .then((users) => {
          for (const u of users) {
            if (!u) continue;
            this.notificationService.notifyFeatureRequestMention(u, {
              requestId: fr.id,
              projectId: fr.projectId,
              title: fr.title,
              mentionerName: commenterName || "Someone",
            });
          }
        })
        .catch((e) => console.error("[featureRequest] mention notify failed:", e.message));
    }

    if (fr.submittedById && fr.submittedById !== actor.id) {
      const mentionedUserIds = mentions.map((m) => m.userId);
      this.authRepo
        .findUserById(fr.submittedById)
        .then((submitter) => {
          if (submitter) {
            this.notificationService.notifyFeatureRequestComment(submitter, {
              requestId: fr.id,
              projectId: fr.projectId,
              title: fr.title,
              commenterName: commenterName || "Someone",
              mentionedUserIds,
            });
          }
        })
        .catch((e) => console.error("[featureRequest] comment notify failed:", e.message));
    }

    return comment;
  }

  async deleteComment(actor, id, commentId) {
    const fr = await this.getAccessible(actor, id);

    const comment = await this.commentRepo.findById(commentId);
    if (!comment || comment.deletedAt || comment.featureRequestId !== id) {
      throw new AppError("Comment not found", 404);
    }
    if (
      comment.authorId !== actor.id &&
      !(await this.projectService.canManageProject(actor, fr.projectId))
    ) {
      throw new AppError("You can only delete your own comments", 403);
    }
    if (await this.commentRepo.hasReplies(commentId)) {
      throw new AppError("This comment has replies — delete those first", 422);
    }
    await this.commentRepo.softDelete(commentId);
    await this.frRepo.decrementCommentCount(id);
  }

  // Editing is author-only — unlike delete, a moderator silently rewriting
  // someone else's words isn't the same kind of override as removing them.
  async editComment(actor, id, commentId, body) {
    await this.getAccessible(actor, id);
    const comment = await this.commentRepo.findById(commentId);
    if (!comment || comment.deletedAt || comment.featureRequestId !== id) {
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
    const fr = await this.getAccessible(actor, id);
    await this.projectService.assertCanContribute(actor, fr.projectId);
    const comment = await this.commentRepo.findById(commentId);
    if (!comment || comment.deletedAt || comment.featureRequestId !== id) {
      throw new AppError("Comment not found", 404);
    }
    await this.commentRepo.setReaction(commentId, actor.id, reaction);
    return this.commentRepo.findById(commentId);
  }
}

module.exports = { FeatureRequestService };
