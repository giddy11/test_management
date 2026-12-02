// modules/featureRequest/tests/featureRequest.service.spec.js
const { FeatureRequestService } = require("../services/featureRequest.service");
const { permissionsFor } = require("../../../test/actors");

function makeFrRepo() {
  return {
    fetchPaginated: jest.fn(),
    findById: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    softDelete: jest.fn(),
    incrementCommentCount: jest.fn(),
    decrementCommentCount: jest.fn(),
  };
}

function makeVoteRepo() {
  return {
    votedSetForUser: jest.fn().mockResolvedValue(new Set()),
    toggle: jest.fn(),
  };
}

function makeCommentRepo() {
  return {
    fetchPaginated: jest.fn(),
    findById: jest.fn(),
    create: jest.fn(),
    softDelete: jest.fn(),
    hasReplies: jest.fn().mockResolvedValue(false),
  };
}

function makeAuthRepo() {
  return {
    findByRole: jest.fn().mockResolvedValue([]),
    findByRoleAndOrg: jest.fn().mockResolvedValue([]),
    findUserById: jest.fn().mockResolvedValue(null),
  };
}

function makeNotificationService() {
  return {
    notifyNewFeatureRequest: jest.fn(),
    notifyFeatureRequestStatusChanged: jest.fn(),
    notifyFeatureRequestComment: jest.fn(),
  };
}

function makeProjectService() {
  return {
    getProject: jest.fn().mockResolvedValue({ id: "proj-1", organizationId: "org-1" }),
    // Default mimics the real rule: admins pass, plain users don't (override
    // canManageProject/assertCanManageProject in team-lead tests).
    canManageProject: jest.fn().mockImplementation(async (actor) => actor.role !== "user"),
    // Anyone on the project can take part; override to reject for a read-only viewer.
    assertCanContribute: jest.fn().mockResolvedValue(undefined),
    assertCanManageProject: jest.fn().mockImplementation(async (actor) => {
      if (actor.role === "user") {
        const err = new Error("Only admins or this project's team lead can do this");
        err.statusCode = 403;
        throw err;
      }
    }),
  };
}

function makeMemberRepo() {
  return {
    findMemberUsers: jest.fn().mockResolvedValue([]),
    // Default: any assignee is a project member — override per test for the
    // "assignee must belong to the project" cases.
    getRole: jest.fn().mockResolvedValue("member"),
  };
}

function makeHistoryRepo() {
  return { create: jest.fn().mockResolvedValue(undefined) };
}

// The organisation's Roles & access settings. Default: submitters may change
// the status of what they submitted (the shipped default).
function makeAccessSettings() {
  return { reportersCanChangeStatus: jest.fn().mockResolvedValue(true) };
}

const admin ={ id: "admin-1", role: "admin", permissions: permissionsFor("admin"), organizationId: "org-1" };
const user = { id: "user-1", role: "user", permissions: permissionsFor("user"), organizationId: "org-1" };

const fr = {
  id: "fr-1",
  projectId: "proj-1",
  title: "Dark mode",
  description: "Please add dark mode",
  status: "new",
  category: null,
  submittedById: "user-1",
  upvoteCount: 0,
  commentCount: 0,
  adminResponse: null,
  deletedAt: null,
};

describe("FeatureRequestService", () => {
  let frRepo, voteRepo, commentRepo, authRepo, notificationService, projectService, memberRepo, historyRepo, accessSettings, service;

  beforeEach(() => {
    frRepo = makeFrRepo();
    voteRepo = makeVoteRepo();
    commentRepo = makeCommentRepo();
    authRepo = makeAuthRepo();
    notificationService = makeNotificationService();
    projectService = makeProjectService();
    memberRepo = makeMemberRepo();
    historyRepo = makeHistoryRepo();
    accessSettings = makeAccessSettings();
    service = new FeatureRequestService(
      frRepo,
      voteRepo,
      commentRepo,
      authRepo,
      notificationService,
      projectService,
      memberRepo,
      historyRepo,
      accessSettings
    );
  });

  describe("fetchFeatureRequests", () => {
    it("checks project access then annotates each row with hasVoted + denormalized commentCount", async () => {
      const withComments = { ...fr, commentCount: 3 };
      frRepo.fetchPaginated.mockResolvedValue({ data: [withComments], meta: { page: 1 } });
      voteRepo.votedSetForUser.mockResolvedValue(new Set(["fr-1"]));

      const result = await service.fetchFeatureRequests(user, { projectId: "proj-1", page: 1, limit: 20, sort: "top" });

      expect(projectService.getProject).toHaveBeenCalledWith(user, "proj-1");
      expect(result.data).toEqual([{ request: withComments, extra: { hasVoted: true, commentCount: 3 } }]);
    });
  });

  describe("getFeatureRequest", () => {
    it("throws 404 when missing", async () => {
      frRepo.findById.mockResolvedValue(null);
      await expect(service.getFeatureRequest(user, "fr-1")).rejects.toMatchObject({ statusCode: 404 });
    });

    it("throws 404 when soft-deleted", async () => {
      frRepo.findById.mockResolvedValue({ ...fr, deletedAt: new Date() });
      await expect(service.getFeatureRequest(user, "fr-1")).rejects.toMatchObject({ statusCode: 404 });
    });

    it("checks project access via the request's projectId, then returns vote/comment annotations", async () => {
      frRepo.findById.mockResolvedValue(fr);
      voteRepo.votedSetForUser.mockResolvedValue(new Set());
      const result = await service.getFeatureRequest(user, "fr-1");
      expect(projectService.getProject).toHaveBeenCalledWith(user, "proj-1");
      expect(result.request).toBe(fr);
      expect(result.extra).toEqual({ hasVoted: false, commentCount: 0 });
    });

    it("propagates a 403 from the project access check", async () => {
      frRepo.findById.mockResolvedValue(fr);
      projectService.getProject.mockRejectedValue({ statusCode: 403 });
      await expect(service.getFeatureRequest(user, "fr-1")).rejects.toMatchObject({ statusCode: 403 });
    });
  });

  describe("createFeatureRequest", () => {
    it("checks project access then creates with status NEW, submittedById, and projectId", async () => {
      frRepo.create.mockResolvedValue({ ...fr, id: "fr-2" });
      const created = await service.createFeatureRequest(user, {
        projectId: "proj-1",
        title: "Dark mode",
        description: "Please add dark mode",
      });
      expect(projectService.getProject).toHaveBeenCalledWith(user, "proj-1");
      expect(frRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: "proj-1",
          status: "new",
          submittedById: "user-1",
        })
      );
      expect(created.id).toBe("fr-2");
    });

    it("seeds feature_request_status_history with the new stage at creation", async () => {
      const createdAt = new Date("2026-01-01T00:00:00Z");
      frRepo.create.mockResolvedValue({ ...fr, id: "fr-2", createdAt });
      await service.createFeatureRequest(user, {
        projectId: "proj-1",
        title: "Dark mode",
        description: "Please add dark mode",
      });
      await Promise.resolve();
      expect(historyRepo.create).toHaveBeenCalledWith({
        featureRequestId: "fr-2",
        status: "new",
        enteredAt: createdAt,
        actorId: user.id,
      });
    });
  });

  describe("updateStatus", () => {
    it("throws 404 when missing", async () => {
      frRepo.findById.mockResolvedValue(null);
      await expect(service.updateStatus(admin, "fr-1", { status: "planned" })).rejects.toMatchObject({
        statusCode: 404,
      });
    });

    it("checks project access, then patches status and sets statusUpdatedAt", async () => {
      frRepo.findById.mockResolvedValue(fr);
      frRepo.update.mockResolvedValue({ ...fr, status: "planned" });
      await service.updateStatus(admin, "fr-1", { status: "planned" });
      expect(projectService.getProject).toHaveBeenCalledWith(admin, "proj-1");
      expect(frRepo.update).toHaveBeenCalledWith(
        "fr-1",
        expect.objectContaining({ status: "planned", statusUpdatedAt: expect.any(Date) })
      );
    });

    it("stamps firstResponseAt the first time status changes away from new", async () => {
      frRepo.findById.mockResolvedValue(fr);
      frRepo.update.mockResolvedValue({ ...fr, status: "planned" });
      await service.updateStatus(admin, "fr-1", { status: "planned" });
      expect(frRepo.update).toHaveBeenCalledWith(
        "fr-1",
        expect.objectContaining({ status: "planned", firstResponseAt: expect.any(Date) })
      );
    });

    it("stamps resolvedAt and closedAt together when status reaches done", async () => {
      frRepo.findById.mockResolvedValue(fr);
      frRepo.update.mockResolvedValue({ ...fr, status: "done" });
      await service.updateStatus(admin, "fr-1", { status: "done" });
      expect(frRepo.update).toHaveBeenCalledWith(
        "fr-1",
        expect.objectContaining({ status: "done", resolvedAt: expect.any(Date), closedAt: expect.any(Date) })
      );
    });

    it("stamps resolvedAt/closedAt when status reaches rejected too", async () => {
      frRepo.findById.mockResolvedValue(fr);
      frRepo.update.mockResolvedValue({ ...fr, status: "rejected" });
      await service.updateStatus(admin, "fr-1", { status: "rejected" });
      expect(frRepo.update).toHaveBeenCalledWith(
        "fr-1",
        expect.objectContaining({ status: "rejected", resolvedAt: expect.any(Date), closedAt: expect.any(Date) })
      );
    });

    describe("status only moves forward", () => {
      it.each([
        ["under_review", "new"],
        ["planned", "under_review"],
        ["in_progress", "new"],
      ])("rejects going back from %s to %s", async (current, next) => {
        frRepo.findById.mockResolvedValue({ ...fr, status: current });
        await expect(service.updateStatus(admin, "fr-1", { status: next })).rejects.toMatchObject({
          statusCode: 422,
        });
        expect(frRepo.update).not.toHaveBeenCalled();
      });

      it.each([
        ["done", "in_progress"],
        ["done", "rejected"],
        ["done", "new"],
      ])("treats %s as final — rejects moving to %s", async (current, next) => {
        frRepo.findById.mockResolvedValue({ ...fr, status: current, resolvedAt: new Date(), closedAt: new Date() });
        await expect(service.updateStatus(admin, "fr-1", { status: next })).rejects.toMatchObject({
          statusCode: 422,
        });
        expect(frRepo.update).not.toHaveBeenCalled();
      });

      describe("reopening a rejected request", () => {
        const rejected = {
          ...fr,
          status: "rejected",
          resolvedAt: new Date("2026-01-01"),
          closedAt: new Date("2026-01-01"),
        };

        it("can be reopened and assigned to someone in one save", async () => {
          frRepo.findById.mockResolvedValue(rejected);
          frRepo.update.mockResolvedValue({ ...rejected, status: "under_review", assignedToId: "dev-1" });
          await service.updateStatus(admin, "fr-1", { status: "under_review", assignedToId: "dev-1" });
          expect(frRepo.update).toHaveBeenCalledWith(
            "fr-1",
            expect.objectContaining({ status: "under_review", assignedToId: "dev-1" })
          );
        });

        it.each(["new", "under_review", "planned", "in_progress", "ready_for_review"])(
          "can be reopened to %s",
          async (next) => {
            frRepo.findById.mockResolvedValue({ ...rejected, assignedToId: "dev-1" });
            frRepo.update.mockResolvedValue({ ...rejected, status: next });
            await service.updateStatus(admin, "fr-1", { status: next });
            expect(frRepo.update).toHaveBeenCalledWith("fr-1", expect.objectContaining({ status: next }));
          }
        );

        it("stops counting as resolved once reopened", async () => {
          frRepo.findById.mockResolvedValue(rejected);
          frRepo.update.mockResolvedValue({ ...rejected, status: "planned" });
          await service.updateStatus(admin, "fr-1", { status: "planned" });
          expect(frRepo.update).toHaveBeenCalledWith(
            "fr-1",
            expect.objectContaining({ status: "planned", resolvedAt: null, closedAt: null })
          );
        });

        it("is stamped resolved again if it is rejected a second time", async () => {
          frRepo.findById.mockResolvedValue({ ...fr, status: "planned", resolvedAt: null, closedAt: null });
          frRepo.update.mockResolvedValue({ ...fr, status: "rejected" });
          await service.updateStatus(admin, "fr-1", { status: "rejected" });
          expect(frRepo.update).toHaveBeenCalledWith(
            "fr-1",
            expect.objectContaining({ resolvedAt: expect.any(Date), closedAt: expect.any(Date) })
          );
        });

        it("can't jump straight from rejected to Done", async () => {
          frRepo.findById.mockResolvedValue(rejected);
          await expect(service.updateStatus(admin, "fr-1", { status: "done" })).rejects.toMatchObject({
            statusCode: 422,
          });
          expect(frRepo.update).not.toHaveBeenCalled();
        });

        it("can't be given an assignee while it stays rejected, and says to reopen it", async () => {
          frRepo.findById.mockResolvedValue(rejected);
          await expect(service.updateStatus(admin, "fr-1", { assignedToId: "dev-1" })).rejects.toMatchObject({
            statusCode: 422,
            message: expect.stringContaining("Reopen"),
          });
          expect(frRepo.update).not.toHaveBeenCalled();
        });

        it("still needs an assignee to be reopened into a stage that requires one", async () => {
          frRepo.findById.mockResolvedValue(rejected); // no assignee
          await expect(service.updateStatus(admin, "fr-1", { status: "in_progress" })).rejects.toMatchObject({
            statusCode: 422,
          });
          expect(frRepo.update).not.toHaveBeenCalled();
        });

        it("is for the team lead or the submitter, like any other status change", async () => {
          frRepo.findById.mockResolvedValue({ ...rejected, submittedById: "someone-else" });
          await expect(service.updateStatus(user, "fr-1", { status: "planned" })).rejects.toMatchObject({
            statusCode: 403,
          });
          expect(frRepo.update).not.toHaveBeenCalled();

          frRepo.findById.mockResolvedValue({ ...rejected, submittedById: "user-1" });
          frRepo.update.mockResolvedValue({ ...rejected, status: "planned" });
          await service.updateStatus(user, "fr-1", { status: "planned" });
          expect(frRepo.update).toHaveBeenCalledWith("fr-1", expect.objectContaining({ status: "planned" }));
        });
      });

      it.each([
        ["new", "under_review"],
        ["under_review", "in_progress"],
        ["in_progress", "done"],
      ])("allows moving forward from %s to %s, skipping stages if needed", async (current, next) => {
        // Under Review and In Progress need an assignee — already assigned, so
        // that never trips here (its own describe below covers the rule itself).
        frRepo.findById.mockResolvedValue({ ...fr, status: current, assignedToId: "dev-1" });
        frRepo.update.mockResolvedValue({ ...fr, status: next });
        await service.updateStatus(admin, "fr-1", { status: next });
        expect(frRepo.update).toHaveBeenCalledWith("fr-1", expect.objectContaining({ status: next }));
      });

      it.each(["new", "under_review", "planned", "in_progress", "ready_for_review"])(
        "allows rejecting from %s, even when an existing assignee is echoed back unchanged",
        async (current) => {
          const assigned = current === "new" ? null : "dev-1";
          frRepo.findById.mockResolvedValue({ ...fr, status: current, assignedToId: assigned });
          frRepo.update.mockResolvedValue({ ...fr, status: "rejected", assignedToId: assigned });
          await service.updateStatus(admin, "fr-1", {
            status: "rejected",
            ...(assigned ? { assignedToId: assigned } : {}),
          });
          expect(frRepo.update).toHaveBeenCalledWith("fr-1", expect.objectContaining({ status: "rejected" }));
        }
      );

      it("lets response/priority be updated on a rejected request that still has its prior assignee", async () => {
        const rejectedWithAssignee = {
          ...fr,
          status: "rejected",
          assignedToId: "dev-1",
          resolvedAt: new Date(),
          closedAt: new Date(),
        };
        frRepo.findById.mockResolvedValue(rejectedWithAssignee);
        frRepo.update.mockResolvedValue({ ...rejectedWithAssignee, adminResponse: "Out of scope", priority: 2 });

        await service.updateStatus(admin, "fr-1", {
          status: "rejected",
          assignedToId: "dev-1",
          adminResponse: "Out of scope",
          priority: 2,
        });

        expect(frRepo.update).toHaveBeenCalledWith(
          "fr-1",
          expect.objectContaining({ adminResponse: "Out of scope", priority: 2 })
        );
      });

      it("still lets the response be edited without changing the status, even once done", async () => {
        const done = { ...fr, status: "done", resolvedAt: new Date(), closedAt: new Date() };
        frRepo.findById.mockResolvedValue(done);
        frRepo.update.mockResolvedValue({ ...done, adminResponse: "Shipped in 2.4" });

        await service.updateStatus(admin, "fr-1", { status: "done", adminResponse: "Shipped in 2.4" });
        await service.updateStatus(admin, "fr-1", { adminResponse: "Shipped in 2.4" });

        expect(frRepo.update).toHaveBeenCalledTimes(2);
        expect(frRepo.update).toHaveBeenCalledWith(
          "fr-1",
          expect.not.objectContaining({ resolvedAt: null, closedAt: null })
        );
      });
    });

    describe("Under Review and In Progress need an assignee", () => {
      it.each(["under_review", "in_progress"])(
        "rejects moving to %s with no assignee, in the request or already on it",
        async (status) => {
          frRepo.findById.mockResolvedValue(fr); // status: "new", no assignee
          await expect(service.updateStatus(admin, "fr-1", { status })).rejects.toMatchObject({
            statusCode: 422,
          });
          expect(frRepo.update).not.toHaveBeenCalled();
        }
      );

      it("rejects clearing the assignee while the request stays Under Review", async () => {
        frRepo.findById.mockResolvedValue({ ...fr, status: "under_review", assignedToId: "dev-1" });
        await expect(service.updateStatus(admin, "fr-1", { assignedToId: null })).rejects.toMatchObject({
          statusCode: 422,
        });
        expect(frRepo.update).not.toHaveBeenCalled();
      });

      it("allows moving to Under Review when an assignee is picked in the same request", async () => {
        frRepo.findById.mockResolvedValue(fr);
        frRepo.update.mockResolvedValue({ ...fr, status: "under_review", assignedToId: "dev-1" });
        await service.updateStatus(admin, "fr-1", { status: "under_review", assignedToId: "dev-1" });
        expect(frRepo.update).toHaveBeenCalledWith(
          "fr-1",
          expect.objectContaining({ status: "under_review", assignedToId: "dev-1" })
        );
      });

      it("allows moving to In Progress when the request is already assigned", async () => {
        frRepo.findById.mockResolvedValue({ ...fr, status: "under_review", assignedToId: "dev-1" });
        frRepo.update.mockResolvedValue({ ...fr, status: "in_progress" });
        await service.updateStatus(admin, "fr-1", { status: "in_progress" });
        expect(frRepo.update).toHaveBeenCalledWith("fr-1", expect.objectContaining({ status: "in_progress" }));
      });

      it("allows clearing the assignee in the same request that moves the status to Planned", async () => {
        frRepo.findById.mockResolvedValue({ ...fr, status: "under_review", assignedToId: "dev-1" });
        frRepo.update.mockResolvedValue({ ...fr, status: "planned", assignedToId: null });
        await service.updateStatus(admin, "fr-1", { status: "planned", assignedToId: null });
        expect(frRepo.update).toHaveBeenCalledWith(
          "fr-1",
          expect.objectContaining({ status: "planned", assignedToId: null })
        );
      });

      it("doesn't retroactively block an unrelated edit on a pre-existing unassigned Under Review request", async () => {
        const legacy = { ...fr, status: "under_review", assignedToId: null };
        frRepo.findById.mockResolvedValue(legacy);
        frRepo.update.mockResolvedValue({ ...legacy, adminResponse: "Still looking into it" });
        await service.updateStatus(admin, "fr-1", { adminResponse: "Still looking into it" });
        expect(frRepo.update).toHaveBeenCalledWith(
          "fr-1",
          expect.objectContaining({ adminResponse: "Still looking into it" })
        );
      });
    });

    describe("an assignee must belong to the project", () => {
      it("rejects an assignee who isn't a project member", async () => {
        memberRepo.getRole.mockResolvedValue(null);
        frRepo.findById.mockResolvedValue({ ...fr, status: "under_review" });
        await expect(
          service.updateStatus(admin, "fr-1", { assignedToId: "outsider-1" })
        ).rejects.toMatchObject({ statusCode: 422 });
        expect(memberRepo.getRole).toHaveBeenCalledWith("proj-1", "outsider-1");
        expect(frRepo.update).not.toHaveBeenCalled();
      });

      it("accepts an assignee who is a project member", async () => {
        memberRepo.getRole.mockResolvedValue("member");
        frRepo.findById.mockResolvedValue({ ...fr, status: "under_review" });
        frRepo.update.mockResolvedValue({ ...fr, status: "under_review", assignedToId: "dev-1" });
        await service.updateStatus(admin, "fr-1", { assignedToId: "dev-1" });
        expect(frRepo.update).toHaveBeenCalledWith("fr-1", expect.objectContaining({ assignedToId: "dev-1" }));
      });

      // "planned" doesn't require an assignee, so clearing one is allowed there.
      it("never checks membership when clearing the assignee", async () => {
        frRepo.findById.mockResolvedValue({ ...fr, status: "planned", assignedToId: "dev-1" });
        frRepo.update.mockResolvedValue({ ...fr, status: "planned", assignedToId: null });
        await service.updateStatus(admin, "fr-1", { assignedToId: null });
        expect(memberRepo.getRole).not.toHaveBeenCalled();
        expect(frRepo.update).toHaveBeenCalledWith("fr-1", expect.objectContaining({ assignedToId: null }));
      });
    });

    it("records a feature_request_status_history row when the status changes", async () => {
      frRepo.findById.mockResolvedValue(fr);
      frRepo.update.mockResolvedValue({ ...fr, status: "planned" });
      await service.updateStatus(admin, "fr-1", { status: "planned" });
      await Promise.resolve();
      expect(historyRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          featureRequestId: "fr-1",
          status: "planned",
          enteredAt: expect.any(Date),
          actorId: admin.id,
        })
      );
    });

    it("stamps firstResponseAt when an admin replies without moving the status", async () => {
      frRepo.findById.mockResolvedValue(fr);
      frRepo.update.mockResolvedValue({ ...fr, adminResponse: "On our radar" });
      await service.updateStatus(admin, "fr-1", { adminResponse: "On our radar" });
      expect(frRepo.update).toHaveBeenCalledWith(
        "fr-1",
        expect.objectContaining({ adminResponse: "On our radar", firstResponseAt: expect.any(Date) })
      );
      expect(frRepo.update).toHaveBeenCalledWith("fr-1", expect.not.objectContaining({ status: expect.anything() }));
    });

    it("doesn't treat a resubmitted, unchanged status as a first response", async () => {
      frRepo.findById.mockResolvedValue(fr);
      frRepo.update.mockResolvedValue(fr);
      await service.updateStatus(admin, "fr-1", { status: "new" });
      expect(frRepo.update).toHaveBeenCalledWith("fr-1", {});
    });

    it("doesn't record history when the status is unchanged", async () => {
      frRepo.findById.mockResolvedValue(fr);
      frRepo.update.mockResolvedValue({ ...fr, adminResponse: "noted" });
      await service.updateStatus(admin, "fr-1", { adminResponse: "noted" });
      await Promise.resolve();
      expect(historyRepo.create).not.toHaveBeenCalled();
    });

    describe("editing the write-up's content", () => {
      it("lets the submitter (a plain user) correct their own request", async () => {
        frRepo.findById.mockResolvedValue(fr); // submittedById: "user-1"
        frRepo.update.mockResolvedValue({ ...fr, title: "Dark mode for the dashboard" });
        await service.updateStatus(user, "fr-1", {
          title: "Dark mode for the dashboard",
          description: "Please add a dark theme to the dashboard",
        });
        expect(projectService.assertCanManageProject).not.toHaveBeenCalled();
        expect(frRepo.update).toHaveBeenCalledWith("fr-1", {
          title: "Dark mode for the dashboard",
          description: "Please add a dark theme to the dashboard",
        });
      });

      it("forbids a plain user who isn't the submitter", async () => {
        frRepo.findById.mockResolvedValue({ ...fr, submittedById: "someone-else" });
        await expect(service.updateStatus(user, "fr-1", { title: "Hijacked" })).rejects.toMatchObject({
          statusCode: 403,
        });
        expect(frRepo.update).not.toHaveBeenCalled();
      });

      it("lets an admin edit a request someone else submitted", async () => {
        frRepo.findById.mockResolvedValue(fr);
        frRepo.update.mockResolvedValue({ ...fr, description: "Fixed typo" });
        await service.updateStatus(admin, "fr-1", { description: "Fixed typo" });
        expect(frRepo.update).toHaveBeenCalledWith("fr-1", { description: "Fixed typo" });
      });

      describe("once the request is In Progress or later", () => {
        const LOCKED = ["in_progress", "done", "rejected"];

        it.each(LOCKED)(
          "refuses to edit the write-up while the request is %s — even for its submitter",
          async (status) => {
            frRepo.findById.mockResolvedValue({ ...fr, status }); // submittedById: "user-1"
            await expect(service.updateStatus(user, "fr-1", { title: "Clearer title" })).rejects.toMatchObject({
              statusCode: 422,
            });
            expect(frRepo.update).not.toHaveBeenCalled();
          }
        );

        it.each(LOCKED)("refuses an admin too while the request is %s", async (status) => {
          frRepo.findById.mockResolvedValue({ ...fr, status });
          await expect(service.updateStatus(admin, "fr-1", { description: "Fixed typo" })).rejects.toMatchObject({
            statusCode: 422,
          });
          expect(frRepo.update).not.toHaveBeenCalled();
        });

        it("locks every field of the write-up, not just the title", async () => {
          frRepo.findById.mockResolvedValue({ ...fr, status: "in_progress" });
          for (const patch of [
            { description: "x" },
            { category: "x" },
            { module: "x" },
            { referenceLinks: ["https://example.com"] },
          ]) {
            await expect(service.updateStatus(admin, "fr-1", patch)).rejects.toMatchObject({ statusCode: 422 });
          }
          expect(frRepo.update).not.toHaveBeenCalled();
        });

        it("still lets the team triage it: status, response and assignee", async () => {
          frRepo.findById.mockResolvedValue({ ...fr, status: "in_progress", assignedToId: "dev-1" });
          frRepo.update.mockResolvedValue({ ...fr, status: "done" });
          await service.updateStatus(admin, "fr-1", { status: "done", adminResponse: "Shipped" });
          expect(frRepo.update).toHaveBeenCalledWith(
            "fr-1",
            expect.objectContaining({ status: "done", adminResponse: "Shipped" })
          );
        });

        it("still allows the edit while New, Under Review, or Planned, alongside triage in the same request", async () => {
          frRepo.findById.mockResolvedValue({ ...fr, status: "planned", assignedToId: "dev-1" });
          frRepo.update.mockResolvedValue({ ...fr, title: "Clearer title" });
          await service.updateStatus(admin, "fr-1", { title: "Clearer title", adminResponse: "Noted" });
          expect(frRepo.update).toHaveBeenCalledWith(
            "fr-1",
            expect.objectContaining({ title: "Clearer title", adminResponse: "Noted" })
          );
        });
      });

      it("lets the submitter (not a team lead) move the status, with the usual history and notifications", async () => {
        frRepo.findById.mockResolvedValue(fr); // submittedById: "user-1"
        frRepo.update.mockResolvedValue({ ...fr, status: "planned" });
        await service.updateStatus(user, "fr-1", { status: "planned" });
        await new Promise((r) => setImmediate(r));
        expect(projectService.assertCanManageProject).not.toHaveBeenCalled();
        expect(frRepo.update).toHaveBeenCalledWith(
          "fr-1",
          expect.objectContaining({ status: "planned", statusUpdatedAt: expect.any(Date) })
        );
        expect(historyRepo.create).toHaveBeenCalledWith(
          expect.objectContaining({ featureRequestId: "fr-1", status: "planned" })
        );
      });

      describe("when the organisation has stopped reporters changing status", () => {
        beforeEach(() => accessSettings.reportersCanChangeStatus.mockResolvedValue(false));

        it("refuses the submitter's status change, asking about their own organisation", async () => {
          frRepo.findById.mockResolvedValue(fr); // submittedById: "user-1"
          await expect(service.updateStatus(user, "fr-1", { status: "planned" })).rejects.toMatchObject({
            statusCode: 403,
          });
          expect(accessSettings.reportersCanChangeStatus).toHaveBeenCalledWith("org-1");
          expect(frRepo.update).not.toHaveBeenCalled();
        });

        it("still lets the submitter correct the write-up", async () => {
          frRepo.findById.mockResolvedValue(fr);
          frRepo.update.mockResolvedValue({ ...fr, title: "Dark mode everywhere" });
          await service.updateStatus(user, "fr-1", { title: "Dark mode everywhere" });
          expect(frRepo.update).toHaveBeenCalledWith("fr-1", { title: "Dark mode everywhere" });
        });

        it("still lets a submitter who leads the project change the status", async () => {
          projectService.assertCanManageProject.mockResolvedValue(undefined);
          frRepo.findById.mockResolvedValue(fr);
          frRepo.update.mockResolvedValue({ ...fr, status: "planned" });
          await service.updateStatus(user, "fr-1", { status: "planned" });
          expect(frRepo.update).toHaveBeenCalled();
        });
      });

      it("still holds the submitter to the status rules", async () => {
        frRepo.findById.mockResolvedValue({ ...fr, status: "done" });
        await expect(service.updateStatus(user, "fr-1", { status: "planned" })).rejects.toMatchObject({
          statusCode: 422,
        });
        frRepo.findById.mockResolvedValue(fr); // new, no assignee
        await expect(service.updateStatus(user, "fr-1", { status: "in_progress" })).rejects.toMatchObject({
          statusCode: 422,
        });
        expect(frRepo.update).not.toHaveBeenCalled();
      });

      it("forbids the submitter from replying, assigning or prioritising — even alongside a status change", async () => {
        frRepo.findById.mockResolvedValue({ ...fr, status: "under_review", assignedToId: "dev-1" });
        await expect(service.updateStatus(user, "fr-1", { adminResponse: "noted" })).rejects.toMatchObject({
          statusCode: 403,
        });
        await expect(service.updateStatus(user, "fr-1", { assignedToId: "dev-2" })).rejects.toMatchObject({
          statusCode: 403,
        });
        await expect(
          service.updateStatus(user, "fr-1", { status: "planned", priority: 1 })
        ).rejects.toMatchObject({ statusCode: 403 });
        expect(frRepo.update).not.toHaveBeenCalled();
      });

      it("clears optional fields when null is sent", async () => {
        frRepo.findById.mockResolvedValue(fr);
        frRepo.update.mockResolvedValue(fr);
        await service.updateStatus(user, "fr-1", { category: null, module: null, referenceLinks: null });
        expect(frRepo.update).toHaveBeenCalledWith("fr-1", { category: null, module: null, referenceLinks: null });
      });
    });
  });

  describe("deleteFeatureRequest", () => {
    it("throws 404 when missing", async () => {
      frRepo.findById.mockResolvedValue(null);
      await expect(service.deleteFeatureRequest(admin, "fr-1")).rejects.toMatchObject({ statusCode: 404 });
    });

    it("soft-deletes after existence + access checks", async () => {
      frRepo.findById.mockResolvedValue(fr);
      await service.deleteFeatureRequest(admin, "fr-1");
      expect(projectService.getProject).toHaveBeenCalledWith(admin, "proj-1");
      expect(frRepo.softDelete).toHaveBeenCalledWith("fr-1");
    });
  });

  describe("toggleVote", () => {
    it("throws 404 when the request is missing", async () => {
      frRepo.findById.mockResolvedValue(null);
      await expect(service.toggleVote(user, "fr-1")).rejects.toMatchObject({ statusCode: 404 });
    });

    it("checks project access then delegates to the vote repository's atomic toggle", async () => {
      frRepo.findById.mockResolvedValue(fr);
      voteRepo.toggle.mockResolvedValue({ voted: true, upvoteCount: 1 });
      const result = await service.toggleVote(user, "fr-1");
      expect(projectService.getProject).toHaveBeenCalledWith(user, "proj-1");
      expect(voteRepo.toggle).toHaveBeenCalledWith("fr-1", "user-1");
      expect(result).toEqual({ voted: true, upvoteCount: 1 });
    });
  });

  describe("addComment", () => {
    it("throws 404 when the request is missing", async () => {
      frRepo.findById.mockResolvedValue(null);
      await expect(service.addComment(user, "fr-1", "hello")).rejects.toMatchObject({ statusCode: 404 });
    });

    it("checks project access, creates the comment, and bumps the denormalized count", async () => {
      frRepo.findById.mockResolvedValue(fr);
      authRepo.findUserById.mockResolvedValue({ id: "admin-1", firstName: "Ada", lastName: "Min" });
      commentRepo.create.mockResolvedValue({ id: "c-1", body: "hello" });

      const result = await service.addComment(admin, "fr-1", "hello");

      expect(projectService.getProject).toHaveBeenCalledWith(admin, "proj-1");
      expect(commentRepo.create).toHaveBeenCalledWith({
        featureRequestId: "fr-1",
        parentId: null,
        authorId: "admin-1",
        authorName: "Ada Min",
        body: "hello",
        mentions: [],
      });
      expect(frRepo.incrementCommentCount).toHaveBeenCalledWith("fr-1");
      expect(result).toEqual({ id: "c-1", body: "hello" });
    });
  });

  describe("deleteComment", () => {
    const comment = { id: "c-1", featureRequestId: "fr-1", authorId: "user-1", deletedAt: null };

    it("throws 404 when the request itself is missing", async () => {
      frRepo.findById.mockResolvedValue(null);
      await expect(service.deleteComment(user, "fr-1", "c-1")).rejects.toMatchObject({ statusCode: 404 });
    });

    it("throws 404 when the comment is missing", async () => {
      frRepo.findById.mockResolvedValue(fr);
      commentRepo.findById.mockResolvedValue(null);
      await expect(service.deleteComment(user, "fr-1", "c-1")).rejects.toMatchObject({ statusCode: 404 });
    });

    it("throws 404 when the comment belongs to a different request", async () => {
      frRepo.findById.mockResolvedValue(fr);
      commentRepo.findById.mockResolvedValue({ ...comment, featureRequestId: "fr-2" });
      await expect(service.deleteComment(user, "fr-1", "c-1")).rejects.toMatchObject({ statusCode: 404 });
    });

    it("allows the comment author to delete it and decrements the denormalized count", async () => {
      frRepo.findById.mockResolvedValue(fr);
      commentRepo.findById.mockResolvedValue(comment);
      await service.deleteComment(user, "fr-1", "c-1");
      expect(projectService.getProject).toHaveBeenCalledWith(user, "proj-1");
      expect(commentRepo.softDelete).toHaveBeenCalledWith("c-1");
      expect(frRepo.decrementCommentCount).toHaveBeenCalledWith("fr-1");
    });

    it("allows an admin to delete someone else's comment", async () => {
      frRepo.findById.mockResolvedValue(fr);
      commentRepo.findById.mockResolvedValue(comment);
      await service.deleteComment(admin, "fr-1", "c-1");
      expect(commentRepo.softDelete).toHaveBeenCalledWith("c-1");
    });

    it("forbids a non-author, non-admin from deleting it", async () => {
      frRepo.findById.mockResolvedValue(fr);
      commentRepo.findById.mockResolvedValue(comment);
      const other = { id: "other-1", role: "user", permissions: permissionsFor("user"), organizationId: "org-1" };
      await expect(service.deleteComment(other, "fr-1", "c-1")).rejects.toMatchObject({ statusCode: 403 });
      expect(frRepo.decrementCommentCount).not.toHaveBeenCalled();
    });

    it("refuses to delete a comment that still has replies", async () => {
      frRepo.findById.mockResolvedValue(fr);
      commentRepo.findById.mockResolvedValue(comment);
      commentRepo.hasReplies.mockResolvedValue(true);
      await expect(service.deleteComment(user, "fr-1", "c-1")).rejects.toMatchObject({ statusCode: 422 });
      expect(commentRepo.softDelete).not.toHaveBeenCalled();
      expect(frRepo.decrementCommentCount).not.toHaveBeenCalled();
    });
  });
});


describe("FeatureRequestService — project-level authority", () => {
  const viewer = { id: "viewer-1", role: "user", permissions: new Set(["project.read", "project.readall"]), organizationId: "org-1" };

  function build() {
    const ctx = {};
    ctx.frRepo = {
      findById: jest.fn().mockResolvedValue({ id: "fr-1", projectId: "proj-1", status: "new", deletedAt: null }),
      create: jest.fn(),
      update: jest.fn(),
      incrementCommentCount: jest.fn(),
    };
    ctx.voteRepo = { toggle: jest.fn() };
    ctx.commentRepo = { create: jest.fn() };
    ctx.projectService = makeProjectService();
    ctx.projectService.assertCanContribute.mockRejectedValue(
      Object.assign(new Error("You have read-only access to this project"), { statusCode: 403 })
    );
    ctx.service = new FeatureRequestService(
      ctx.frRepo,
      ctx.voteRepo,
      ctx.commentRepo,
      makeAuthRepo(),
      {},
      ctx.projectService,
      {},
      {},
      makeAccessSettings()
    );
    return ctx;
  }

  it("cannot raise a request, vote on one, or comment", async () => {
    const { service, frRepo, voteRepo, commentRepo } = build();
    await expect(
      service.createFeatureRequest(viewer, { projectId: "proj-1", title: "t", description: "d" })
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.toggleVote(viewer, "fr-1")).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.addComment(viewer, "fr-1", "hi")).rejects.toMatchObject({ statusCode: 403 });
    expect(frRepo.create).not.toHaveBeenCalled();
    expect(voteRepo.toggle).not.toHaveBeenCalled();
    expect(commentRepo.create).not.toHaveBeenCalled();
  });

  it("changing a request's status is the lead's call, with no finer split", async () => {
    const { service, projectService, frRepo } = build();
    projectService.assertCanManageProject.mockImplementation(async () => {
      throw Object.assign(new Error("Only this project's team lead or an administrator can do this"), {
        statusCode: 403,
      });
    });
    await expect(service.updateStatus(viewer, "fr-1", { status: "planned" })).rejects.toMatchObject({
      statusCode: 403,
    });
    expect(frRepo.update).not.toHaveBeenCalled();
  });
});
