// modules/serviceDesk/tests/serviceRequestAttachment.spec.ts
// Opening a file on an IT request through the API: the storage account can
// block public links to PDFs and zips, so the server reads the file
// (StorageService.readFile). The file is only handed over to someone who may see
// the request, and a file sent with an IT-only note is "not found" to anyone who
// isn't IT. How the bytes are fetched is covered in
// shared/services/tests/storage.service.spec.js.

jest.mock("../../../shared/utils/mailer", () => ({}));

import { ServiceRequestService } from "../services/serviceRequest.service";

const requester: any = { id: "emma", organizationId: "org-1", permissions: ["servicerequest.create"] };
const agent: any = { id: "ivan", organizationId: "org-1", permissions: ["servicedesk.work"] };
const stranger: any = { id: "sam", organizationId: "org-1", permissions: ["servicerequest.create"] };

const openRequest = { id: "req-1", requesterId: "emma", requestedForId: "emma", status: "in_progress" };

const pdf = {
  id: "file-1",
  requestId: "req-1",
  commentId: null,
  fileName: "quote.pdf",
  fileUrl: "https://cdn.example/raw/upload/testmate/service-requests/quote_x.pdf",
  filePublicId: "testmate/service-requests/quote_x.pdf",
  mimeType: "application/pdf",
  resourceType: "raw",
  uploadedById: "emma",
};

function setup({ request = openRequest as any, file = pdf as any, comment = null as any } = {}) {
  const repo = {
    findRow: jest.fn().mockResolvedValue(request),
    isApprover: jest.fn().mockResolvedValue(false),
    findAttachment: jest.fn().mockResolvedValue(file),
    findComment: jest.fn().mockResolvedValue(comment),
  };
  const desk = {
    orgOf: jest.fn((a: any) => a.organizationId),
    assertEnabled: jest.fn().mockResolvedValue(undefined),
  };
  const storage = { readFile: jest.fn().mockResolvedValue({ buffer: Buffer.from([9]), mimeType: "application/pdf" }) };
  const service = new ServiceRequestService(repo as any, desk as any, {} as any, {} as any, {} as any, {} as any, storage as any);
  return { service, repo, desk, storage };
}

describe("ServiceRequestService.readAttachment", () => {
  it("hands the requester the file on their own request", async () => {
    const { service, storage } = setup();

    const file = await service.readAttachment(requester, "req-1", "file-1");

    expect(storage.readFile).toHaveBeenCalledWith({
      url: pdf.fileUrl,
      publicId: pdf.filePublicId,
      mimeType: "application/pdf",
      resourceType: "raw",
    });
    expect(file).toMatchObject({ fileName: "quote.pdf", mimeType: "application/pdf" });
    expect([...file.buffer]).toEqual([9]);
  });

  it("hands IT the file too", async () => {
    const { service } = setup();
    await expect(service.readAttachment(agent, "req-1", "file-1")).resolves.toMatchObject({ fileName: "quote.pdf" });
  });

  it("is a 404 for someone who can't see the request", async () => {
    const { service, repo, storage } = setup();

    await expect(service.readAttachment(stranger, "req-1", "file-1")).rejects.toMatchObject({ statusCode: 404 });
    expect(repo.findAttachment).not.toHaveBeenCalled();
    expect(storage.readFile).not.toHaveBeenCalled();
  });

  it("lets an approver on the request open its files", async () => {
    const { service, repo } = setup();
    repo.isApprover.mockResolvedValue(true);

    await expect(service.readAttachment(stranger, "req-1", "file-1")).resolves.toMatchObject({ fileName: "quote.pdf" });
  });

  it("keeps a draft to its requester, even from IT", async () => {
    const { service, storage } = setup({ request: { ...openRequest, status: "draft" } });

    await expect(service.readAttachment(agent, "req-1", "file-1")).rejects.toMatchObject({ statusCode: 404 });
    expect(storage.readFile).not.toHaveBeenCalled();
    await expect(service.readAttachment(requester, "req-1", "file-1")).resolves.toBeDefined();
  });

  it("is a 404 for a file that isn't on this request", async () => {
    const { service, repo, storage } = setup();
    repo.findAttachment.mockResolvedValue(null);

    await expect(service.readAttachment(requester, "req-1", "file-9")).rejects.toMatchObject({ statusCode: 404 });
    expect(repo.findAttachment).toHaveBeenCalledWith("req-1", "file-9");
    expect(storage.readFile).not.toHaveBeenCalled();
  });

  it("is a 404 for a request that doesn't exist", async () => {
    const { service, repo, storage } = setup();
    repo.findRow.mockResolvedValue(null);

    await expect(service.readAttachment(requester, "req-9", "file-1")).rejects.toMatchObject({ statusCode: 404 });
    expect(storage.readFile).not.toHaveBeenCalled();
  });

  it("does nothing while IT requests is switched off", async () => {
    const { service, desk, repo, storage } = setup();
    desk.assertEnabled.mockRejectedValue(Object.assign(new Error("IT requests is not turned on"), { statusCode: 403 }));

    await expect(service.readAttachment(requester, "req-1", "file-1")).rejects.toMatchObject({ statusCode: 403 });
    expect(repo.findRow).not.toHaveBeenCalled();
    expect(storage.readFile).not.toHaveBeenCalled();
  });
});

describe("ServiceRequestService.readAttachment — files sent with a message", () => {
  const publicNote = { id: "msg-1", requestId: "req-1", isInternal: false, deletedAt: null };
  const itOnlyNote = { ...publicNote, id: "msg-2", isInternal: true };
  const sent = { ...pdf, id: "file-2", commentId: "msg-1" };

  it("hands the requester a file sent with a public message", async () => {
    const { service, repo } = setup({ file: sent, comment: publicNote });

    await expect(service.readAttachment(requester, "req-1", "file-2")).resolves.toMatchObject({ fileName: "quote.pdf" });
    expect(repo.findComment).toHaveBeenCalledWith("req-1", "msg-1");
  });

  it("hides a file sent with an IT-only note from the requester", async () => {
    const { service, storage } = setup({ file: { ...sent, commentId: "msg-2" }, comment: itOnlyNote });

    await expect(service.readAttachment(requester, "req-1", "file-2")).rejects.toMatchObject({
      statusCode: 404,
      message: "File not found",
    });
    expect(storage.readFile).not.toHaveBeenCalled();
  });

  it("shows IT a file sent with an IT-only note", async () => {
    const { service } = setup({ file: { ...sent, commentId: "msg-2" }, comment: itOnlyNote });

    await expect(service.readAttachment(agent, "req-1", "file-2")).resolves.toMatchObject({ fileName: "quote.pdf" });
  });

  it("is a 404 once the message it came with is deleted", async () => {
    const { service, storage } = setup({ file: sent, comment: { ...publicNote, deletedAt: new Date() } });

    await expect(service.readAttachment(requester, "req-1", "file-2")).rejects.toMatchObject({ statusCode: 404 });
    expect(storage.readFile).not.toHaveBeenCalled();
  });
});
