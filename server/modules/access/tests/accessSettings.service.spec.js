// modules/access/tests/accessSettings.service.spec.js
//
// The organisation's access settings: what an organisation gets before anyone
// saves, that each organisation only ever reads and writes its own row, and
// that a real change is audited.
const { AccessSettingsService } = require("../services/accessSettings.service");

const admin = { id: "admin-1", organizationId: "org-1" };

function build(row = null) {
  const repo = {
    find: jest.fn().mockResolvedValue(row),
    save: jest.fn(async (organizationId, patch) => ({
      organizationId,
      ...patch,
      updatedAt: new Date("2026-12-02T10:00:00.000Z"),
    })),
  };
  const activity = { log: jest.fn() };
  return { repo, activity, service: new AccessSettingsService(repo, activity) };
}

describe("AccessSettingsService", () => {
  it("lets reporters change status until an administrator says otherwise", async () => {
    const { service, repo } = build(null);
    await expect(service.get(admin)).resolves.toEqual({ reportersChangeStatus: true, updatedAt: null });
    await expect(service.reportersCanChangeStatus("org-1")).resolves.toBe(true);
    expect(repo.find).toHaveBeenCalledWith("org-1");
  });

  it("follows the organisation's saved choice", async () => {
    const { service } = build({ organizationId: "org-1", reportersChangeStatus: false, updatedAt: new Date() });
    await expect(service.reportersCanChangeStatus("org-1")).resolves.toBe(false);
    await expect(service.get(admin)).resolves.toMatchObject({ reportersChangeStatus: false });
  });

  it("saves to the administrator's own organisation and audits the change", async () => {
    const { service, repo, activity } = build(null);
    const saved = await service.update(admin, { reportersChangeStatus: false });

    expect(repo.save).toHaveBeenCalledWith("org-1", { reportersChangeStatus: false, updatedById: "admin-1" });
    expect(saved).toEqual({ reportersChangeStatus: false, updatedAt: "2026-12-02T10:00:00.000Z" });
    expect(activity.log).toHaveBeenCalledWith(
      admin,
      expect.objectContaining({
        action: "access.settings_updated",
        metadata: { before: { reportersChangeStatus: true }, after: { reportersChangeStatus: false } },
      })
    );
  });

  it("doesn't audit a save that changes nothing", async () => {
    const { service, activity } = build({ organizationId: "org-1", reportersChangeStatus: true, updatedAt: new Date() });
    await service.update(admin, { reportersChangeStatus: true });
    expect(activity.log).not.toHaveBeenCalled();
  });

  it("refuses someone with no organisation", async () => {
    const { service, repo } = build(null);
    await expect(service.get({ id: "x", organizationId: null })).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.update({ id: "x", organizationId: null }, { reportersChangeStatus: false })).rejects.toMatchObject({
      statusCode: 403,
    });
    expect(repo.save).not.toHaveBeenCalled();
  });
});
