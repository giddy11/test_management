// modules/featureRequest/tests/featureRequestAttachment.service.spec.js
// Opening a feature request's file through the API: the storage account can
// block public links to PDFs and zips, so the server reads the file
// (StorageService.readFile) after the same access check as the list. How the
// bytes are fetched is covered in shared/services/tests/storage.service.spec.js.
const { FeatureRequestAttachmentService } = require("../services/featureRequestAttachment.service");

const actor = { id: "user-1", role: "user", organizationId: "org-1", permissions: [] };

const pdfRow = {
  id: "att-1",
  featureRequestId: "fr-1",
  fileName: "mockup.pdf",
  fileUrl: "https://cdn.example/raw/upload/testmate/feature-requests/mockup_x.pdf",
  filePublicId: "testmate/feature-requests/mockup_x.pdf",
  mimeType: "application/pdf",
};

function setup({ row = pdfRow } = {}) {
  const attachmentRepo = { findById: jest.fn().mockResolvedValue(row) };
  const featureRequestService = { getAccessible: jest.fn().mockResolvedValue({ id: "fr-1", projectId: "p-1" }) };
  const storage = { readFile: jest.fn().mockResolvedValue({ buffer: Buffer.from([4, 5]), mimeType: "application/pdf" }) };
  const service = new FeatureRequestAttachmentService(attachmentRepo, featureRequestService, storage);
  return { service, attachmentRepo, featureRequestService, storage };
}

describe("FeatureRequestAttachmentService.readAttachment", () => {
  it("reads the file from storage after the access check", async () => {
    const { service, storage, featureRequestService } = setup();

    const file = await service.readAttachment(actor, "fr-1", "att-1");

    expect(featureRequestService.getAccessible).toHaveBeenCalledWith(actor, "fr-1");
    expect(storage.readFile).toHaveBeenCalledWith({
      url: pdfRow.fileUrl,
      publicId: pdfRow.filePublicId,
      mimeType: "application/pdf",
    });
    expect(file).toMatchObject({ fileName: "mockup.pdf", mimeType: "application/pdf" });
    expect([...file.buffer]).toEqual([4, 5]);
  });

  it("doesn't touch storage when the person can't open the feature request", async () => {
    const { service, featureRequestService, storage } = setup();
    featureRequestService.getAccessible.mockRejectedValue(Object.assign(new Error("Forbidden"), { statusCode: 403 }));

    await expect(service.readAttachment(actor, "fr-1", "att-1")).rejects.toThrow("Forbidden");
    expect(storage.readFile).not.toHaveBeenCalled();
  });

  it("won't hand over another feature request's attachment", async () => {
    const { service, storage } = setup({ row: { ...pdfRow, featureRequestId: "fr-2" } });

    await expect(service.readAttachment(actor, "fr-1", "att-1")).rejects.toMatchObject({ statusCode: 404 });
    expect(storage.readFile).not.toHaveBeenCalled();
  });

  it("is a 404 for an attachment that doesn't exist", async () => {
    const { service, attachmentRepo, storage } = setup();
    attachmentRepo.findById.mockResolvedValue(null);

    await expect(service.readAttachment(actor, "fr-1", "att-9")).rejects.toMatchObject({ statusCode: 404 });
    expect(storage.readFile).not.toHaveBeenCalled();
  });
});
