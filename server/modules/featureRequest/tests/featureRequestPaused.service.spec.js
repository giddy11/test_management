// modules/featureRequest/tests/featureRequestPaused.service.spec.js
// The paused status on feature requests: it is entered only from a stage still being
// worked, remembers where it was paused from (pausedFrom), and resumes there, later,
// or by rejecting — never earlier. While paused, a request keeps the write-up and
// assignee rules of the stage it was paused from.
const { FeatureRequestService } = require("../services/featureRequest.service");
const { permissionsFor } = require("../../../test/actors");

const admin = { id: "admin-1", role: "admin", permissions: permissionsFor("admin"), organizationId: "org-1" };

const fr = {
  id: "fr-1",
  projectId: "proj-1",
  title: "Dark mode",
  description: "Please add dark mode",
  status: "new",
  pausedFrom: null,
  category: null,
  submittedById: "user-1",
  assignedToId: "dev-1", // assigned, so landing on In Progress never trips the assignee rule
  upvoteCount: 0,
  commentCount: 0,
  adminResponse: null,
  firstResponseAt: null,
  resolvedAt: null,
  closedAt: null,
  deletedAt: null,
};

// A request as it stands once paused from `from`.
const pausedFrom = (from, extra = {}) => ({ ...fr, status: "paused", pausedFrom: from, ...extra });

describe("FeatureRequestService — paused", () => {
  let frRepo, historyRepo, service;

  beforeEach(() => {
    frRepo = { findById: jest.fn(), update: jest.fn() };
    historyRepo = { create: jest.fn().mockResolvedValue(undefined) };
    const projectService = {
      getProject: jest.fn().mockResolvedValue({ id: "proj-1", organizationId: "org-1" }),
      canManageProject: jest.fn().mockResolvedValue(true),
      assertCanContribute: jest.fn().mockResolvedValue(undefined),
      assertCanManageProject: jest.fn().mockResolvedValue(undefined),
    };
    const authRepo = {
      findByRole: jest.fn().mockResolvedValue([]),
      findByRoleAndOrg: jest.fn().mockResolvedValue([]),
      findUserById: jest.fn().mockResolvedValue(null),
    };
    const notificationService = {
      notifyNewFeatureRequest: jest.fn(),
      notifyFeatureRequestStatusChanged: jest.fn(),
      notifyFeatureRequestComment: jest.fn(),
    };
    const memberRepo = { findMemberUsers: jest.fn().mockResolvedValue([]), getRole: jest.fn().mockResolvedValue("member") };
    service = new FeatureRequestService(
      frRepo,
      { votedSetForUser: jest.fn().mockResolvedValue(new Set()), toggle: jest.fn() },
      { fetchPaginated: jest.fn(), findById: jest.fn(), create: jest.fn(), softDelete: jest.fn() },
      authRepo,
      notificationService,
      projectService,
      memberRepo,
      historyRepo,
      { reportersCanChangeStatus: jest.fn().mockResolvedValue(true) }
    );
  });

  const update = (data) => service.updateStatus(admin, "fr-1", data);
  const lastPatch = () => frRepo.update.mock.calls.at(-1)[1];

  describe("pausing", () => {
    it.each(["new", "under_review", "planned", "in_progress"])(
      "pauses a request that is %s and remembers where it was",
      async (from) => {
        frRepo.findById.mockResolvedValue({ ...fr, status: from });
        frRepo.update.mockResolvedValue({ ...fr, status: "paused" });
        await update({ status: "paused" });
        expect(frRepo.update).toHaveBeenCalledWith("fr-1", expect.objectContaining({ status: "paused", pausedFrom: from }));
      }
    );

    it.each(["ready_for_review", "done", "rejected"])("refuses to pause a request that is %s", async (from) => {
      frRepo.findById.mockResolvedValue({ ...fr, status: from });
      await expect(update({ status: "paused" })).rejects.toMatchObject({
        statusCode: 422,
        message: expect.stringMatching(/still being worked on/),
      });
      expect(frRepo.update).not.toHaveBeenCalled();
    });

    it("records a feature_request_status_history row for paused", async () => {
      frRepo.findById.mockResolvedValue({ ...fr, status: "in_progress" });
      frRepo.update.mockResolvedValue({ ...fr, status: "paused" });
      await update({ status: "paused" });
      await Promise.resolve();
      expect(historyRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ featureRequestId: "fr-1", status: "paused", enteredAt: expect.any(Date), actorId: admin.id })
      );
    });

    it("treats pausing a request that is already paused as no change", async () => {
      frRepo.findById.mockResolvedValue(pausedFrom("planned"));
      frRepo.update.mockResolvedValue(pausedFrom("planned"));
      await update({ status: "paused" });
      await Promise.resolve();
      expect(lastPatch()).not.toHaveProperty("pausedFrom");
      expect(historyRepo.create).not.toHaveBeenCalled();
    });
  });

  describe("resuming", () => {
    it.each(["new", "under_review", "planned", "in_progress"])(
      "resumes at %s, where it was paused, and forgets the origin",
      async (from) => {
        frRepo.findById.mockResolvedValue(pausedFrom(from));
        frRepo.update.mockResolvedValue({ ...fr, status: from });
        await update({ status: from });
        expect(frRepo.update).toHaveBeenCalledWith("fr-1", expect.objectContaining({ status: from, pausedFrom: null }));
      }
    );

    it.each([
      ["planned", "new"],
      ["planned", "under_review"],
      ["in_progress", "planned"],
    ])("refuses to resume earlier: paused from %s, not %s", async (from, next) => {
      frRepo.findById.mockResolvedValue(pausedFrom(from));
      await expect(update({ status: next })).rejects.toMatchObject({
        statusCode: 422,
        message: expect.stringMatching(/can only resume at/),
      });
      expect(frRepo.update).not.toHaveBeenCalled();
    });

    it("names the stage it was paused from when it refuses", async () => {
      frRepo.findById.mockResolvedValue(pausedFrom("planned"));
      await expect(update({ status: "under_review" })).rejects.toMatchObject({
        message: expect.stringContaining('resume at "Planned"'),
      });
    });

    it.each([
      ["new", "planned"],
      ["planned", "in_progress"],
      ["planned", "ready_for_review"],
      ["in_progress", "done"],
    ])("lets a request paused from %s go ahead to %s", async (from, next) => {
      frRepo.findById.mockResolvedValue(pausedFrom(from));
      frRepo.update.mockResolvedValue({ ...fr, status: next });
      await update({ status: next });
      expect(frRepo.update).toHaveBeenCalledWith("fr-1", expect.objectContaining({ status: next, pausedFrom: null }));
    });

    it.each(["new", "under_review", "planned", "in_progress"])("can reject a request paused from %s", async (from) => {
      frRepo.findById.mockResolvedValue(pausedFrom(from));
      frRepo.update.mockResolvedValue({ ...fr, status: "rejected" });
      await update({ status: "rejected" });
      expect(frRepo.update).toHaveBeenCalledWith("fr-1", expect.objectContaining({ status: "rejected", pausedFrom: null }));
    });

    it("stamps resolvedAt and closedAt when it skips ahead to done", async () => {
      frRepo.findById.mockResolvedValue(pausedFrom("in_progress"));
      frRepo.update.mockResolvedValue({ ...fr, status: "done" });
      await update({ status: "done" });
      expect(lastPatch()).toMatchObject({ status: "done", resolvedAt: expect.any(Date), closedAt: expect.any(Date) });
    });

    it("still needs an assignee to resume into in_progress", async () => {
      frRepo.findById.mockResolvedValue(pausedFrom("planned", { assignedToId: null }));
      await expect(update({ status: "in_progress" })).rejects.toMatchObject({
        statusCode: 422,
        message: expect.stringMatching(/without an assignee/),
      });
      expect(frRepo.update).not.toHaveBeenCalled();
    });
  });

  describe("while paused, a request stands where it was paused from", () => {
    it("keeps the write-up editable if it was paused before work started", async () => {
      frRepo.findById.mockResolvedValue(pausedFrom("new"));
      frRepo.update.mockResolvedValue(pausedFrom("new", { title: "Dark theme" }));
      await update({ title: "Dark theme" });
      expect(frRepo.update).toHaveBeenCalledWith("fr-1", expect.objectContaining({ title: "Dark theme" }));
    });

    it("keeps the write-up locked if it was paused once work had started", async () => {
      frRepo.findById.mockResolvedValue(pausedFrom("in_progress"));
      await expect(update({ title: "Dark theme" })).rejects.toMatchObject({
        statusCode: 422,
        message: expect.stringMatching(/can no longer be edited/),
      });
      expect(frRepo.update).not.toHaveBeenCalled();
    });

    it("won't assign someone to a request paused from new", async () => {
      frRepo.findById.mockResolvedValue(pausedFrom("new", { assignedToId: null }));
      await expect(update({ assignedToId: "dev-1" })).rejects.toMatchObject({
        statusCode: 422,
        message: expect.stringMatching(/before assigning someone/),
      });
      expect(frRepo.update).not.toHaveBeenCalled();
    });

    it("assigns someone to a request paused from planned", async () => {
      frRepo.findById.mockResolvedValue(pausedFrom("planned", { assignedToId: null }));
      frRepo.update.mockResolvedValue(pausedFrom("planned", { assignedToId: "dev-1" }));
      await update({ assignedToId: "dev-1" });
      expect(frRepo.update).toHaveBeenCalledWith("fr-1", expect.objectContaining({ assignedToId: "dev-1" }));
    });
  });

  describe("an assignee handing a request back for review", () => {
    it("is refused for a paused request: it is no longer waiting on them", async () => {
      frRepo.findById.mockResolvedValue(pausedFrom("in_progress"));
      await expect(service.submitForReview({ ...admin, id: "dev-1" }, "fr-1")).rejects.toMatchObject({
        statusCode: 409,
        message: expect.stringMatching(/no longer waiting on you/),
      });
      expect(frRepo.update).not.toHaveBeenCalled();
    });
  });
});
