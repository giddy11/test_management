// modules/bug/tests/bugAttachment.service.spec.js
// Reading an attachment's bytes through the API: the web app can't open a zip
// or PDF from its storage link when the storage account blocks public delivery
// of those (a 401), so the server reads it (StorageService.readFile) after the
// access check. How the bytes are fetched is StorageService's job and is covered
// in shared/services/tests/storage.service.spec.js; this spec is the gate.
const { BugAttachmentService } = require("../services/bugAttachment.service");

const actor = { id: "user-1", role: "user", organizationId: "org-1", permissions: [] };

const zipRow = {
  id: "att-1",
  bugId: "bug-1",
  fileName: "session-replay.zip",
  fileUrl: "https://cdn.example/raw/upload/testmate/bugs/session-replay_x.zip",
  filePublicId: "testmate/bugs/session-replay_x.zip",
  mimeType: "application/zip",
};

function setup({ row = zipRow } = {}) {
  const attachmentRepo = { findById: jest.fn().mockResolvedValue(row) };
  const bugService = { getAccessible: jest.fn().mockResolvedValue({ id: "bug-1", projectId: "p-1" }) };
  const storage = { readFile: jest.fn().mockResolvedValue({ buffer: Buffer.from([1, 2, 3]), mimeType: "application/zip" }) };
  const service = new BugAttachmentService(attachmentRepo, bugService, storage);
  return { service, attachmentRepo, bugService, storage };
}

describe("BugAttachmentService.readAttachment", () => {
  it("reads the file from storage after the access check", async () => {
    const { service, storage, bugService } = setup();

    const file = await service.readAttachment(actor, "bug-1", "att-1");

    expect(bugService.getAccessible).toHaveBeenCalledWith(actor, "bug-1");
    expect(storage.readFile).toHaveBeenCalledWith({
      url: zipRow.fileUrl,
      publicId: zipRow.filePublicId,
      mimeType: "application/zip",
    });
    expect(file).toMatchObject({ fileName: "session-replay.zip", mimeType: "application/zip" });
    expect([...file.buffer]).toEqual([1, 2, 3]);
  });

  it("doesn't touch storage when the person can't open the bug", async () => {
    const { service, bugService, storage } = setup();
    bugService.getAccessible.mockRejectedValue(Object.assign(new Error("Forbidden"), { statusCode: 403 }));

    await expect(service.readAttachment(actor, "bug-1", "att-1")).rejects.toThrow("Forbidden");
    expect(storage.readFile).not.toHaveBeenCalled();
  });

  it("won't hand over another bug's attachment", async () => {
    const { service, storage } = setup({ row: { ...zipRow, bugId: "bug-2" } });

    await expect(service.readAttachment(actor, "bug-1", "att-1")).rejects.toMatchObject({ statusCode: 404 });
    expect(storage.readFile).not.toHaveBeenCalled();
  });

  it("is a 404 for an attachment that doesn't exist", async () => {
    const { service, attachmentRepo, storage } = setup();
    attachmentRepo.findById.mockResolvedValue(null);

    await expect(service.readAttachment(actor, "bug-1", "att-9")).rejects.toMatchObject({ statusCode: 404 });
    expect(storage.readFile).not.toHaveBeenCalled();
  });

  it("passes a storage failure on as it is", async () => {
    const { service, storage } = setup();
    storage.readFile.mockRejectedValue(Object.assign(new Error("Couldn't reach file storage"), { statusCode: 502 }));

    await expect(service.readAttachment(actor, "bug-1", "att-1")).rejects.toMatchObject({ statusCode: 502 });
  });
});
