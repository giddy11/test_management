// modules/myWork/tests/myWork.service.spec.ts
// The caller's own work: which kinds count for whom, how the rows become
// per-kind counts, and how list rows are shaped (reference codes, dates).
import { MyWorkService } from "../services/myWork.service";

function serviceWith(
  rows: { counts?: unknown[]; list?: { rows: unknown[]; total: number } } = {},
  itRequestsOn = true
) {
  const repo = {
    counts: jest.fn().mockResolvedValue(rows.counts ?? []),
    list: jest.fn().mockResolvedValue(rows.list ?? { rows: [], total: 0 }),
  };
  const desk = { isEnabled: jest.fn().mockResolvedValue(itRequestsOn) };
  // What decides a status change (projects led, the reporters' setting): not the subject of these tests.
  const members = { findLeadProjectIds: jest.fn().mockResolvedValue([]) };
  const access = { reportersCanChangeStatus: jest.fn().mockResolvedValue(true) };
  return { repo, desk, service: new MyWorkService(repo as any, desk, members as any, access) };
}

const tester = {
  id: "user-1",
  role: "user",
  organizationId: "org-1",
  permissions: ["project.read", "servicerequest.create"],
};

describe("MyWorkService.scopeOf", () => {
  it("counts project items and own IT requests for a tester, not IT's queue", () => {
    const { service } = serviceWith();
    expect(service.scopeOf(tester)).toEqual({
      userId: "user-1",
      organizationId: "org-1",
      seesAllProjects: false,
      sources: { projectItems: true, itAssigned: false, itReported: true },
    });
  });

  it("counts only assigned IT requests for an IT agent without project access", () => {
    const { service } = serviceWith();
    const agent = { id: "agent-1", role: "user", organizationId: "org-1", permissions: ["servicedesk.work"] };
    expect(service.scopeOf(agent)?.sources).toEqual({ projectItems: false, itAssigned: true, itReported: false });
  });

  it("never counts IT requests for a client company's supporter", () => {
    const { service } = serviceWith();
    const supporter = { ...tester, clientCompanyId: "cc-1", permissions: ["servicedesk.work", "servicerequest.create"] };
    expect(service.scopeOf(supporter)?.sources).toEqual({ projectItems: false, itAssigned: false, itReported: false });
  });

  it("leaves IT requests out while the organisation has the module off", async () => {
    const { service, repo, desk } = serviceWith({}, false);
    await service.summary(tester);
    expect(desk.isEnabled).toHaveBeenCalledWith("org-1");
    expect(repo.counts).toHaveBeenCalledWith(
      expect.objectContaining({ sources: { projectItems: true, itAssigned: false, itReported: false } })
    );
  });

  it("doesn't ask about IT requests for someone who can't use them", async () => {
    const { service, desk } = serviceWith();
    const projectsOnly = { ...tester, permissions: ["project.read"] };
    await service.summary(projectsOnly);
    expect(desk.isEnabled).not.toHaveBeenCalled();
  });

  it("sees every project of the organisation with project.readall", () => {
    const { service } = serviceWith();
    const admin = { ...tester, permissions: ["project.read", "project.readall"] };
    expect(service.scopeOf(admin)?.seesAllProjects).toBe(true);
  });

  it("has nothing to count without an organisation", async () => {
    const { service, repo } = serviceWith();
    const orphan = { ...tester, organizationId: null };
    expect(service.scopeOf(orphan)).toBeNull();
    await expect(service.summary(orphan)).resolves.toEqual({ assigned: [], reported: [] });
    expect(repo.counts).not.toHaveBeenCalled();
  });
});

describe("MyWorkService.summary", () => {
  it("folds the rows into per-kind counts in a fixed order", async () => {
    const { service } = serviceWith({
      counts: [
        { side: "assigned", kind: "bug", state: "open", n: 2 },
        { side: "assigned", kind: "ticket", state: "done", n: 5 },
        { side: "assigned", kind: "bug", state: "done", n: 1 },
        { side: "reported", kind: "feature_request", state: "waiting", n: 1 },
        { side: "reported", kind: "feature_request", state: "open", n: 3 },
      ],
    });
    await expect(service.summary(tester)).resolves.toEqual({
      assigned: [
        { kind: "ticket", open: 0, waiting: 0, done: 5 },
        { kind: "bug", open: 2, waiting: 0, done: 1 },
      ],
      reported: [{ kind: "feature_request", open: 3, waiting: 1, done: 0 }],
    });
  });
});

describe("MyWorkService.list", () => {
  it("gives each item its reference code and passes the filters through", async () => {
    const created = new Date("2026-11-03T10:00:00Z");
    const touched = new Date("2026-11-20T08:30:00Z");
    const base = { side: "reported", state: "open", title: "T", status: "s", createdAt: created, touchedAt: touched };
    const { service, repo } = serviceWith({
      list: {
        rows: [
          { ...base, kind: "bug", id: "b1", number: 14, projectId: "p1", projectName: "Shop" },
          { ...base, kind: "it_request", id: "r1", number: 123, projectId: null, projectName: null },
        ],
        total: 2,
      },
    });

    const q = { side: "reported" as const, state: "open" as const, page: 1, limit: 20 };
    const { data, meta } = await service.list(tester, q);

    expect(repo.list).toHaveBeenCalledWith(expect.objectContaining({ userId: "user-1" }), q);
    expect(data.map((d) => d.code)).toEqual(["BF-20261103-014", "SR-000123"]);
    expect(data[0]).toMatchObject({ projectName: "Shop", updatedAt: touched.toISOString(), steps: null });
    expect(meta).toMatchObject({ total: 2, page: 1, hasNext: false });
  });

  it("gives a testing guide its step progress and due date, and no code", async () => {
    const at = new Date("2026-12-01T09:00:00Z");
    const { service } = serviceWith({
      list: {
        rows: [
          {
            side: "assigned", kind: "guide", state: "open", id: "g1", number: null, title: "Checkout",
            status: "in_progress", projectId: "p1", projectName: "Shop", createdAt: at, touchedAt: at,
            stepsDone: 3, stepsTotal: 8, dueDate: "2026-12-10",
          },
        ],
        total: 1,
      },
    });

    const { data } = await service.list(tester, { side: "assigned", page: 1, limit: 20 });

    expect(data[0]).toMatchObject({ code: null, steps: { done: 3, total: 8 }, testers: null, dueDate: "2026-12-10" });
  });

  it("gives a guide the person wrote its testers' progress instead of steps", async () => {
    const at = new Date("2026-12-01T09:00:00Z");
    const { service } = serviceWith({
      list: {
        rows: [
          {
            side: "reported", kind: "guide", state: "open", id: "g2", number: null, title: "Refunds",
            status: "testing", projectId: "p1", projectName: "Shop", createdAt: at, touchedAt: at,
            stepsDone: null, stepsTotal: null, dueDate: "2026-12-08", testersDone: 1, testersTotal: 3,
          },
        ],
        total: 1,
      },
    });

    const { data } = await service.list(tester, { side: "reported", page: 1, limit: 20 });

    expect(data[0]).toMatchObject({ code: null, steps: null, testers: { done: 1, total: 3 }, dueDate: "2026-12-08" });
  });
});
