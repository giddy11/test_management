// modules/bug/tests/bugPaused.service.spec.js
// The Paused status on bugs: it is entered only from statuses still waiting on a fix,
// remembers where it was paused from (pausedFrom), and resumes there or later —
// never earlier. While paused, a bug keeps the report-editing and assignee rules of
// the status it was paused from.
const { BugService } = require("../services/bug.service");
const { permissionsFor } = require("../../../test/actors");

const admin = { id: "admin-1", role: "admin", permissions: permissionsFor("admin"), organizationId: "org-1" };

const bug = {
  id: "bug-1",
  projectId: "proj-1",
  title: "Login button broken",
  description: "Clicking does nothing",
  status: "Open",
  pausedFrom: null,
  severity: "Minor",
  priority: "Medium",
  testCaseId: null,
  testRunId: null,
  reportedById: "user-1",
  assignedToId: "dev-1", // assigned, so landing on In Progress never trips the assignee rule
  firstResponseAt: null,
  resolvedAt: null,
  closedAt: null,
  deletedAt: null,
};

// A bug as it stands once paused from `from`.
const pausedFrom = (from, extra = {}) => ({ ...bug, status: "Paused", pausedFrom: from, ...extra });

describe("BugService — Paused", () => {
  let bugRepo, historyRepo, service;

  beforeEach(() => {
    bugRepo = { findById: jest.fn(), update: jest.fn() };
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
      notifyNewBug: jest.fn(),
      notifyBugStatusChanged: jest.fn(),
      notifyBugAssigned: jest.fn(),
    };
    const memberRepo = { findMemberUsers: jest.fn().mockResolvedValue([]), getRole: jest.fn().mockResolvedValue("member") };
    service = new BugService(
      bugRepo,
      projectService,
      authRepo,
      { findById: jest.fn() },
      { findById: jest.fn() },
      { findById: jest.fn() },
      notificationService,
      memberRepo,
      historyRepo,
      undefined, // commentRepo: the default
      { reportersCanChangeStatus: jest.fn().mockResolvedValue(true) }
    );
  });

  const manage = (data) => service.manageBug(admin, "bug-1", data);
  const lastPatch = () => bugRepo.update.mock.calls.at(-1)[1];

  describe("pausing", () => {
    it.each(["Open", "In Progress", "Reopened"])("pauses a bug that is %s and remembers where it was", async (from) => {
      bugRepo.findById.mockResolvedValue({ ...bug, status: from });
      bugRepo.update.mockResolvedValue({ ...bug, status: "Paused" });
      await manage({ status: "Paused" });
      expect(bugRepo.update).toHaveBeenCalledWith("bug-1", expect.objectContaining({ status: "Paused", pausedFrom: from }));
    });

    it.each(["Fixed", "Verified", "Closed"])("refuses to pause a bug that is already %s", async (from) => {
      bugRepo.findById.mockResolvedValue({ ...bug, status: from, resolvedAt: new Date() });
      await expect(manage({ status: "Paused" })).rejects.toMatchObject({
        statusCode: 422,
        message: expect.stringMatching(/still waiting on a fix/),
      });
      expect(bugRepo.update).not.toHaveBeenCalled();
    });

    it("records a bug_status_history row for Paused", async () => {
      bugRepo.findById.mockResolvedValue({ ...bug, status: "In Progress" });
      bugRepo.update.mockResolvedValue({ ...bug, status: "Paused" });
      await manage({ status: "Paused" });
      await Promise.resolve();
      expect(historyRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ bugId: "bug-1", status: "Paused", enteredAt: expect.any(Date), actorId: admin.id })
      );
    });

    it("treats pausing a bug that is already Paused as no change", async () => {
      bugRepo.findById.mockResolvedValue(pausedFrom("In Progress"));
      bugRepo.update.mockResolvedValue(pausedFrom("In Progress"));
      await manage({ status: "Paused" });
      await Promise.resolve();
      expect(lastPatch()).not.toHaveProperty("pausedFrom");
      expect(historyRepo.create).not.toHaveBeenCalled();
    });
  });

  describe("resuming", () => {
    it.each(["Open", "In Progress", "Reopened"])("resumes at %s, where it was paused, and forgets the origin", async (from) => {
      bugRepo.findById.mockResolvedValue(pausedFrom(from));
      bugRepo.update.mockResolvedValue({ ...bug, status: from });
      await manage({ status: from });
      expect(bugRepo.update).toHaveBeenCalledWith("bug-1", expect.objectContaining({ status: from, pausedFrom: null }));
    });

    it.each([
      ["In Progress", "Open"],
      ["Reopened", "Open"],
    ])("refuses to resume earlier: paused from %s, not %s", async (from, next) => {
      bugRepo.findById.mockResolvedValue(pausedFrom(from));
      await expect(manage({ status: next })).rejects.toMatchObject({
        statusCode: 422,
        message: expect.stringContaining(`resume at "${from}"`),
      });
      expect(bugRepo.update).not.toHaveBeenCalled();
    });

    it.each([
      ["Open", "In Progress"],
      ["Open", "Closed"],
      ["In Progress", "Fixed"],
      ["In Progress", "Verified"],
      ["Reopened", "In Progress"],
    ])("lets a bug paused from %s go ahead to %s", async (from, next) => {
      bugRepo.findById.mockResolvedValue(pausedFrom(from));
      bugRepo.update.mockResolvedValue({ ...bug, status: next });
      await manage({ status: next });
      expect(bugRepo.update).toHaveBeenCalledWith("bug-1", expect.objectContaining({ status: next, pausedFrom: null }));
    });

    it.each(["Open", "In Progress"])("can't resume into Reopened from a bug paused from %s", async (from) => {
      bugRepo.findById.mockResolvedValue(pausedFrom(from));
      await expect(manage({ status: "Reopened" })).rejects.toMatchObject({
        statusCode: 422,
        message: expect.stringMatching(/Only a bug that has been fixed/),
      });
      expect(bugRepo.update).not.toHaveBeenCalled();
    });

    it("stamps resolvedAt when it skips ahead to Fixed", async () => {
      bugRepo.findById.mockResolvedValue(pausedFrom("In Progress"));
      bugRepo.update.mockResolvedValue({ ...bug, status: "Fixed" });
      await manage({ status: "Fixed" });
      expect(lastPatch()).toMatchObject({ status: "Fixed", resolvedAt: expect.any(Date) });
    });

    it("still needs an assignee to resume into In Progress", async () => {
      bugRepo.findById.mockResolvedValue(pausedFrom("Open", { assignedToId: null }));
      await expect(manage({ status: "In Progress" })).rejects.toMatchObject({
        statusCode: 422,
        message: expect.stringMatching(/without an assignee/),
      });
      expect(bugRepo.update).not.toHaveBeenCalled();
    });
  });

  describe("while paused, a bug stands where it was paused from", () => {
    it("keeps the report editable if it was paused before work started", async () => {
      bugRepo.findById.mockResolvedValue(pausedFrom("Open"));
      bugRepo.update.mockResolvedValue(pausedFrom("Open", { title: "Clearer title" }));
      await manage({ title: "Clearer title" });
      expect(bugRepo.update).toHaveBeenCalledWith("bug-1", expect.objectContaining({ title: "Clearer title" }));
    });

    it("keeps the report locked if it was paused once work had started", async () => {
      bugRepo.findById.mockResolvedValue(pausedFrom("In Progress"));
      await expect(manage({ title: "Clearer title" })).rejects.toMatchObject({
        statusCode: 422,
        message: expect.stringMatching(/report can no longer be edited/),
      });
      expect(bugRepo.update).not.toHaveBeenCalled();
    });

    it("lets triage fields change while paused", async () => {
      bugRepo.findById.mockResolvedValue(pausedFrom("In Progress"));
      bugRepo.update.mockResolvedValue(pausedFrom("In Progress", { priority: "High" }));
      await manage({ priority: "High" });
      expect(bugRepo.update).toHaveBeenCalledWith("bug-1", expect.objectContaining({ priority: "High" }));
    });
  });

  describe("an assignee handing a bug back for review", () => {
    it("is refused for a paused bug: it is no longer waiting on them", async () => {
      bugRepo.findById.mockResolvedValue(pausedFrom("Open"));
      await expect(service.submitForReview({ ...admin, id: "dev-1" }, "bug-1")).rejects.toMatchObject({
        statusCode: 409,
        message: expect.stringMatching(/no longer waiting on you/),
      });
      expect(bugRepo.update).not.toHaveBeenCalled();
    });
  });
});
