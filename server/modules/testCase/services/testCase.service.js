// modules/testCase/services/testCase.service.js
const { TestCaseRepository } = require("../repositories/testCase.repository");
const { TestSuiteService } = require("../../testSuite/services/testSuite.service");
const { AuthRepository } = require("../../auth/repositories/auth.repository");
const { TestRunResultRepository } = require("../../testRunResult/repositories/testRunResult.repository");
const { NotificationService } = require("../../notification/services/notification.service");
const { ActivityService } = require("../../activity/services/activity.service");
const { AppError } = require("../../../shared/errors/AppError");
const { seesAllProjects } = require("../../../shared/access/scope");
const { TestCaseStatus } = require("../../../config/constants");
const { PlanLimitsService } = require("../../subscription/services/planLimits.service");

// Human-readable label for an activity summary: names up to 3 users, else a count.
function userLabel(users) {
  const names = users.map(
    (u) => [u.firstName, u.lastName].filter(Boolean).join(" ").trim() || u.email || "a user"
  );
  if (names.length === 0) return "no one";
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
  return `${names.length} users`;
}

// `actor` = { id, role, organizationId }.
class TestCaseService {
  static Instance = new TestCaseService();

  constructor(
    tcRepo = TestCaseRepository.Instance,
    suiteService = TestSuiteService.Instance,
    authRepo = AuthRepository.Instance,
    runResultRepo = TestRunResultRepository.Instance
  ) {
    this.tcRepo = tcRepo;
    this.suiteService = suiteService;
    this.authRepo = authRepo;
    this.runResultRepo = runResultRepo;
  }

  // Throws 409 if any of these users currently has a result recorded against
  // a run that's still in progress — piling on a new assignment mid-run would
  // distract them. Only call this with users being newly added; someone
  // already on the case isn't a new distraction and stays exempt.
  async assertNotBusy(users) {
    if (!users.length) return;
    const busyIds = await this.runResultRepo.findBusyUserIds(users.map((u) => u.id));
    if (!busyIds.size) return;
    const busyUsers = users.filter((u) => busyIds.has(u.id));
    const verb = busyUsers.length === 1 ? "is" : "are";
    throw new AppError(
      `${userLabel(busyUsers)} ${verb} currently executing a test run and can't be assigned new work until it's completed`,
      409
    );
  }

  // Without org-wide project visibility an actor only sees cases assigned to
  // them; project.readall lifts that.
  isRestricted(actor) {
    return !seesAllProjects(actor);
  }

  // Team leads of the suite's project see every case, like admins do.
  async isRestrictedInProject(actor, projectId) {
    if (!this.isRestricted(actor)) return false;
    return !(await this.suiteService.projectService.isTeamLead(actor, projectId));
  }

  async fetchTestCases(actor, params) {
    const suite = await this.suiteService.getTestSuite(actor, params.suite); // org access check
    const restricted = await this.isRestrictedInProject(actor, suite.projectId);
    return this.tcRepo.fetchPaginated({
      ...params,
      suiteId: params.suite,
      assigneeId: restricted ? actor.id : undefined,
    });
  }

  // Taking part in the project a case lives in (adding notes, attaching files).
  // Returns the case's suite so callers don't fetch it twice. An org-wide
  // read-only viewer can open any case but is turned away here.
  async assertCanContribute(actor, tc) {
    const suite = await this.suiteService.getTestSuite(actor, tc.suiteId);
    await this.suiteService.projectService.assertCanContribute(actor, suite.projectId);
    return suite;
  }

  async getTestCase(actor, id) {
    const tc = await this.tcRepo.findById(id);
    if (!tc || tc.deletedAt) {
      throw new AppError("Test case not found", 404);
    }
    const suite = await this.suiteService.getTestSuite(actor, tc.suiteId); // org access check
    const restricted = await this.isRestrictedInProject(actor, suite.projectId);
    if (restricted && !(tc.assignees ?? []).some((u) => u.id === actor.id)) {
      throw new AppError("Test case not found", 404); // hide unassigned cases
    }
    return tc;
  }

  logCaseEvent(actor, action, tc, verb, suite, metadata = {}) {
    ActivityService.Instance.log(actor, {
      action,
      summary: `${verb} test case "${tc.title}"${suite ? ` in suite "${suite.name}"` : ""}`,
      entityType: "test_case",
      entityId: tc.id,
      metadata: { suiteId: tc.suiteId, projectId: suite?.projectId ?? null, ...metadata },
    });
  }

  async createTestCase(actor, data) {
    const suite = await this.suiteService.getTestSuite(actor, data.suite);
    await this.suiteService.projectService.assertCanManageProject(actor, suite.projectId);
    await PlanLimitsService.Instance.assertCanAdd(actor, actor.organizationId, "test_cases");
    const tc = await this.tcRepo.create({
      title: data.title,
      description: data.description ?? null,
      steps: data.steps,
      expectedResult: data.expectedResult,
      priority: data.priority,
      status: data.status ?? TestCaseStatus.DRAFT,
      suiteId: data.suite,
      tags: data.tags ?? null,
      createdById: actor.id,
    });
    this.logCaseEvent(actor, "test_case.created", tc, "Created", suite);
    return tc;
  }

  async updateTestCase(actor, id, data) {
    const tc = await this.getTestCase(actor, id);
    const suiteForCheck = await this.suiteService.getTestSuite(actor, tc.suiteId);
    await this.suiteService.projectService.assertCanManageProject(actor, suiteForCheck.projectId);

    // Activating or retiring a case is covered by the check above: editing a
    // case at all already means being the project's team lead, so there is no
    // finer split to make between writing a case and approving it.

    const patch = {};
    if (data.title !== undefined) patch.title = data.title;
    if (data.description !== undefined) patch.description = data.description;
    if (data.steps !== undefined) patch.steps = data.steps;
    if (data.expectedResult !== undefined) patch.expectedResult = data.expectedResult;
    if (data.priority !== undefined) patch.priority = data.priority;
    if (data.status !== undefined) patch.status = data.status;
    if (data.tags !== undefined) patch.tags = data.tags;

    const updated = await this.tcRepo.update(tc.id, patch);
    this.logCaseEvent(actor, "test_case.updated", tc, "Updated", suiteForCheck);
    return updated;
  }

  async deleteTestCase(actor, id) {
    const tc = await this.getTestCase(actor, id);
    const suite = await this.suiteService.getTestSuite(actor, tc.suiteId);
    await this.suiteService.projectService.assertCanManageProject(actor, suite.projectId);
    await this.tcRepo.softDelete(tc.id);
    this.logCaseEvent(actor, "test_case.deleted", tc, "Deleted", suite);
  }

  // Assign (replace) the set of users on a case + optional deadline. Returns { testCase, addedUsers }.
  async assignUsers(actor, id, { userIds, deadline }) {
    const tc = await this.getTestCase(actor, id);
    const suite = await this.suiteService.getTestSuite(actor, tc.suiteId);
    await this.suiteService.projectService.assertCanManageProject(actor, suite.projectId);

    const before = new Set((tc.assignees ?? []).map((u) => u.id));
    // The dialog sends the whole list back, so someone already on the case who
    // has since been deactivated may stay. findUserById doesn't return them, so
    // they still can't be newly assigned anywhere.
    const deactivated = new Map(
      (tc.assignees ?? []).filter((u) => u.deletedAt).map((u) => [u.id, u])
    );
    // One query for everyone being assigned, not one per person.
    const found = new Map(
      (await this.authRepo.findUsersByIds(userIds.filter((uid) => !deactivated.has(uid)))).map((u) => [u.id, u])
    );
    const users = [];
    for (const uid of userIds) {
      const user = deactivated.get(uid) ?? found.get(uid);
      if (!user) throw new AppError(`User not found: ${uid}`, 404);
      if (user.organizationId !== actor.organizationId) {
        throw new AppError("You can only assign users from your organisation", 403);
      }
      users.push(user);
    }

    const addedUsers = users.filter((u) => !before.has(u.id)); // newly assigned
    await this.assertNotBusy(addedUsers);

    let saved = await this.tcRepo.setAssignees(tc, users.map((u) => ({ id: u.id })));

    if (deadline !== undefined) {
      saved = await this.tcRepo.update(saved.id, { deadline: deadline ?? null });
    }

    ActivityService.Instance.log(actor, {
      action: "test_case.assigned",
      summary:
        users.length === 0
          ? `Cleared assignees on "${tc.title}" in suite "${suite.name}"`
          : `Assigned ${userLabel(users)} to "${tc.title}" in suite "${suite.name}"`,
      entityType: "test_case",
      entityId: tc.id,
      metadata: { suiteId: tc.suiteId, projectId: suite.projectId },
    });

    // Notify newly-assigned users (in-app + email), fire-and-forget.
    // The actor is excluded — nobody is notified about their own action.
    const notifyUsers = addedUsers.filter((u) => u.id !== actor.id);
    if (notifyUsers.length) {
      const me = await this.authRepo.findUserById(actor.id);
      const assignedByName = me
        ? [me.firstName, me.lastName].filter(Boolean).join(" ")
        : "An admin";
      NotificationService.Instance.notifyAssignment(notifyUsers, {
        caseTitle: tc.title,
        caseId: tc.id,
        suiteId: tc.suiteId,
        projectId: suite.projectId,
        assignedByName,
        organizationId: notifyUsers[0]?.organizationId,
      }).catch((e) => console.error("[notify] assignment failed:", e.message));
    }

    return { testCase: saved, addedUsers };
  }

  // Add (or remove) a set of users across many cases at once, in a handful of
  // bulk queries — logged as ONE activity entry. `mode` is "add" (default) or
  // "remove". The add path is idempotent (ON CONFLICT DO NOTHING), so a retried
  // request after a client timeout is a harmless no-op rather than a double-assign.
  async bulkAssignUsers(actor, { caseIds, userIds, deadline, mode = "add" }) {
    // One query for everyone being assigned, not one per person.
    const found = new Map((await this.authRepo.findUsersByIds(userIds)).map((u) => [u.id, u]));
    const users = [];
    for (const uid of userIds) {
      const user = found.get(uid);
      if (!user) throw new AppError(`User not found: ${uid}`, 404);
      if (user.organizationId !== actor.organizationId) {
        throw new AppError("You can only assign users from your organisation", 403);
      }
      users.push(user);
    }

    // Filter to cases in the caller's org, one query — silently drops any the
    // caller can't touch (e.g. cross-org ids), same visibility rule as getTestCase.
    const cases = await this.tcRepo.findBulkAssignable(caseIds, actor.organizationId);
    if (!cases.length) throw new AppError("No accessible test cases in the selection", 404);

    // A 'user' caller must be team lead of every project the selection touches.
    const projectIds = [...new Set(cases.map((c) => c.projectId))];
    for (const pid of projectIds) {
      await this.suiteService.projectService.assertCanManageProject(actor, pid);
    }

    const validIds = cases.map((c) => c.id);
    const sample = cases[0];

    const caseLabel = `${validIds.length} test case${validIds.length === 1 ? "" : "s"}`;
    const suiteLabel = `suite "${sample.suiteName}" in project "${sample.projectName}"`;

    if (mode === "remove") {
      await this.tcRepo.removeAssignees(validIds, userIds);

      ActivityService.Instance.log(actor, {
        action: "test_case.unassigned",
        summary: `Removed ${userLabel(users)} from ${caseLabel} in ${suiteLabel}`,
        entityType: "suite",
        entityId: sample.suiteId,
        metadata: { caseIds: validIds, suiteId: sample.suiteId, projectId: sample.projectId },
      });

      return { assignedCount: validIds.length, mode };
    }

    // Add: figure out who's genuinely new (for notifications) before inserting.
    const existingPairs = await this.tcRepo.findExistingAssigneePairs(validIds, userIds);
    const newlyAssignedUserIds = new Set();
    for (const cid of validIds) {
      for (const uid of userIds) {
        if (!existingPairs.has(`${cid}:${uid}`)) newlyAssignedUserIds.add(uid);
      }
    }

    const newlyAssignedUsers = users.filter((u) => newlyAssignedUserIds.has(u.id));
    await this.assertNotBusy(newlyAssignedUsers);

    await this.tcRepo.addAssignees(validIds, userIds);
    if (deadline !== undefined) {
      await this.tcRepo.setDeadlineForMany(validIds, deadline ?? null);
    }

    // Actor excluded — nobody is notified about their own action.
    const addedUsers = newlyAssignedUsers.filter((u) => u.id !== actor.id);
    if (addedUsers.length) {
      const me = await this.authRepo.findUserById(actor.id);
      const assignedByName = me
        ? [me.firstName, me.lastName].filter(Boolean).join(" ")
        : "An admin";
      // One notification per user for the whole batch (referencing a sample case)
      // instead of one per case — avoids flooding an assignee's inbox.
      NotificationService.Instance.notifyAssignment(addedUsers, {
        caseTitle: sample.title,
        caseId: sample.id,
        suiteId: sample.suiteId,
        projectId: sample.projectId,
        assignedByName,
        organizationId: addedUsers[0]?.organizationId,
      }).catch((e) => console.error("[notify] bulk assignment failed:", e.message));
    }

    ActivityService.Instance.log(actor, {
      action: "test_case.assigned",
      summary: `Assigned ${userLabel(users)} to ${caseLabel} in ${suiteLabel}`,
      entityType: "suite",
      entityId: sample.suiteId,
      metadata: { caseIds: validIds, suiteId: sample.suiteId, projectId: sample.projectId },
    });

    return { assignedCount: validIds.length, mode };
  }
}

module.exports = { TestCaseService };
