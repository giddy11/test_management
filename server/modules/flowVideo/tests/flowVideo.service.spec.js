// modules/flowVideo/tests/flowVideo.service.spec.js
// Flow videos: who may see, share, change and delete one. Storage and the
// database are injected, so this is only the rules.
const { FlowVideoService, MAX_PER_PROJECT } = require("../services/flowVideo.service");

const ada = { id: "user-1", organizationId: "org-1", permissions: [] };
const bob = { id: "user-2", organizationId: "org-1", permissions: [] };
const file = { buffer: Buffer.from("webm"), originalname: "session.webm", mimetype: "video/webm;codecs=vp9", size: 4 };

const row = { id: "v-1", projectId: "p-1", title: "Pay by card", filePublicId: "testmate/flow-videos/abc", createdById: "user-1" };

function setup({ existing = row, count = 0, lead = false } = {}) {
  const videoRepo = {
    findByProject: jest.fn().mockResolvedValue([row]),
    countByProject: jest.fn().mockResolvedValue(count),
    findById: jest.fn().mockResolvedValue(existing),
    create: jest.fn().mockImplementation(async (r) => ({ id: "v-new", ...r })),
    update: jest.fn().mockImplementation(async (id, patch) => ({ ...row, ...patch })),
    delete: jest.fn().mockResolvedValue(undefined),
  };
  const projectService = {
    getProject: jest.fn().mockResolvedValue({ id: "p-1" }),
    assertCanContribute: jest.fn().mockResolvedValue(undefined),
    canManageProject: jest.fn().mockResolvedValue(lead),
  };
  const storage = {
    uploadVideo: jest.fn().mockResolvedValue({ url: "https://cdn.example/v.webm", publicId: "testmate/flow-videos/abc", duration: 41.6 }),
    deleteVideo: jest.fn().mockResolvedValue(undefined),
  };
  const planLimits = { assertCanAdd: jest.fn().mockResolvedValue(undefined) };
  // Nothing is linked to anything here: the links have their own rules.
  const linkRepo = { findByVideoIds: jest.fn().mockResolvedValue([]) };
  const items = { resolveTickets: jest.fn().mockResolvedValue([]) };
  const service = new FlowVideoService(videoRepo, projectService, storage, planLimits, linkRepo, items);
  return { service, videoRepo, projectService, storage, planLimits, linkRepo, items };
}

describe("FlowVideoService.list", () => {
  it("lists a project's videos after the access check", async () => {
    const { service, projectService, videoRepo } = setup();
    expect(await service.list(ada, "p-1")).toEqual([{ ...row, links: [] }]);
    expect(projectService.getProject).toHaveBeenCalledWith(ada, "p-1");
    expect(videoRepo.findByProject).toHaveBeenCalledWith("p-1");
  });

  it("shows nothing to someone without access to the project", async () => {
    const { service, projectService, videoRepo } = setup();
    projectService.getProject.mockRejectedValue(Object.assign(new Error("Forbidden"), { statusCode: 403 }));
    await expect(service.list(bob, "p-1")).rejects.toThrow("Forbidden");
    expect(videoRepo.findByProject).not.toHaveBeenCalled();
  });
});

describe("FlowVideoService.create", () => {
  it("stores the video and the row, within the plan's storage", async () => {
    const { service, storage, videoRepo, planLimits } = setup();
    await service.create(ada, { projectId: "p-1", title: "Pay by card", description: "Cart to receipt" }, file);

    expect(planLimits.assertCanAdd).toHaveBeenCalledWith(ada, "org-1", "storage_gb", 4);
    // WebM: an MP4 copy is made too, for browsers that can't play WebM, and a still for its card.
    expect(storage.uploadVideo).toHaveBeenCalledWith(file.buffer, { folder: "testmate/flow-videos", mp4Copy: true, poster: true });
    expect(videoRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: "p-1",
        title: "Pay by card",
        description: "Cart to receipt",
        mimeType: "video/webm", // the codec suffix is dropped
        fileSizeBytes: 4,
        createdById: "user-1",
        filePublicId: "testmate/flow-videos/abc",
        durationSeconds: 42, // storage's figure when the extension sent none
      })
    );
  });

  it("keeps the length the extension measured", async () => {
    const { service, videoRepo } = setup();
    await service.create(ada, { projectId: "p-1", title: "x", durationSeconds: 75 }, file);
    expect(videoRepo.create).toHaveBeenCalledWith(expect.objectContaining({ durationSeconds: 75 }));
  });

  it("refuses a read-only viewer before anything is stored", async () => {
    const { service, projectService, storage } = setup();
    projectService.assertCanContribute.mockRejectedValue(Object.assign(new Error("read-only"), { statusCode: 403 }));
    await expect(service.create(bob, { projectId: "p-1", title: "x" }, file)).rejects.toThrow("read-only");
    expect(storage.uploadVideo).not.toHaveBeenCalled();
  });

  it("needs a file", async () => {
    const { service } = setup();
    await expect(service.create(ada, { projectId: "p-1", title: "x" }, undefined)).rejects.toMatchObject({ statusCode: 400 });
  });

  it("stops at the most a project keeps", async () => {
    const { service, storage } = setup({ count: MAX_PER_PROJECT });
    await expect(service.create(ada, { projectId: "p-1", title: "x" }, file)).rejects.toMatchObject({ statusCode: 422 });
    expect(storage.uploadVideo).not.toHaveBeenCalled();
  });

  it("is stopped by the plan's storage limit before storing", async () => {
    const { service, planLimits, storage } = setup();
    planLimits.assertCanAdd.mockRejectedValue(Object.assign(new Error("storage full"), { statusCode: 403 }));
    await expect(service.create(ada, { projectId: "p-1", title: "x" }, file)).rejects.toThrow("storage full");
    expect(storage.uploadVideo).not.toHaveBeenCalled();
  });

  it("takes the stored video away again when the row can't be saved", async () => {
    const { service, videoRepo, storage } = setup();
    videoRepo.create.mockRejectedValue(new Error("db down"));
    await expect(service.create(ada, { projectId: "p-1", title: "x" }, file)).rejects.toThrow("db down");
    expect(storage.deleteVideo).toHaveBeenCalledWith("testmate/flow-videos/abc");
  });
});

describe("FlowVideoService.update and remove", () => {
  it("lets the person who shared it rename and delete it", async () => {
    const { service, videoRepo, storage } = setup();
    await service.update(ada, "v-1", { title: "New title", description: "" });
    expect(videoRepo.update).toHaveBeenCalledWith("v-1", { title: "New title", description: null });

    await service.remove(ada, "v-1");
    expect(storage.deleteVideo).toHaveBeenCalledWith("testmate/flow-videos/abc");
    expect(videoRepo.delete).toHaveBeenCalledWith("v-1");
  });

  it("lets the project's team lead change someone else's", async () => {
    const { service, videoRepo } = setup({ lead: true });
    await service.update(bob, "v-1", { title: "Lead edit" });
    expect(videoRepo.update).toHaveBeenCalled();
  });

  it("won't let another member change or delete it", async () => {
    const { service, videoRepo, storage } = setup({ lead: false });
    await expect(service.update(bob, "v-1", { title: "Mine" })).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.remove(bob, "v-1")).rejects.toMatchObject({ statusCode: 403 });
    expect(videoRepo.update).not.toHaveBeenCalled();
    expect(storage.deleteVideo).not.toHaveBeenCalled();
    expect(videoRepo.delete).not.toHaveBeenCalled();
  });

  it("keeps the row when the stored file can't be deleted, so it can be tried again", async () => {
    const { service, videoRepo, storage } = setup();
    storage.deleteVideo.mockRejectedValue(new Error("storage down"));
    await expect(service.remove(ada, "v-1")).rejects.toThrow("storage down");
    expect(videoRepo.delete).not.toHaveBeenCalled();
  });

  it("is a 404 for a video that doesn't exist", async () => {
    const { service } = setup({ existing: null });
    await expect(service.remove(ada, "nope")).rejects.toMatchObject({ statusCode: 404 });
  });
});
