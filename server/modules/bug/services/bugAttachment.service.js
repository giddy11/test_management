// modules/bug/services/bugAttachment.service.js
const { BugAttachmentRepository } = require("../repositories/bugAttachment.repository");
const { BugService } = require("./bug.service");
const { StorageService } = require("../../../shared/services/storage.service");
const { AppError } = require("../../../shared/errors/AppError");
const { normaliseMimeType } = require("../../../shared/middleware/upload.middleware");
const { PlanLimitsService } = require("../../subscription/services/planLimits.service");

const MAX_ATTACHMENTS_PER_BUG = 10;
const CLOUDINARY_FOLDER = "testmate/bugs";

class BugAttachmentService {
  static Instance = new BugAttachmentService();

  constructor(
    attachmentRepo = BugAttachmentRepository.Instance,
    bugService = BugService.Instance,
    storage = StorageService.Instance
  ) {
    this.attachmentRepo = attachmentRepo;
    this.bugService = bugService;
    this.storage = storage;
  }

  async listAttachments(actor, bugId) {
    await this.bugService.getAccessible(actor, bugId); // access check
    return this.attachmentRepo.findByBug(bugId);
  }

  // The bytes of one attachment, for the web app to open itself (the session
  // replay player, PDFs and zips): the storage account can block public links
  // to those, so the server reads the file (StorageService.readFile) after the
  // same access check as the list.
  async readAttachment(actor, bugId, attachmentId) {
    await this.bugService.getAccessible(actor, bugId);
    const attachment = await this.attachmentRepo.findById(attachmentId);
    if (!attachment || attachment.bugId !== bugId) {
      throw new AppError("Attachment not found", 404);
    }
    const { buffer, mimeType } = await this.storage.readFile({
      url: attachment.fileUrl,
      publicId: attachment.filePublicId,
      mimeType: attachment.mimeType,
    });
    return { buffer, mimeType, fileName: attachment.fileName };
  }

  // files: array of { buffer, originalname, mimetype, size } (multer memory files)
  async uploadAttachments(actor, bugId, files) {
    const bug = await this.bugService.getAccessible(actor, bugId);
    await this.bugService.projectService.assertCanContribute(actor, bug.projectId);

    if (!files || files.length === 0) {
      throw new AppError("No files provided", 400);
    }

    const existing = await this.attachmentRepo.countByBug(bugId);
    if (existing + files.length > MAX_ATTACHMENTS_PER_BUG) {
      throw new AppError(`A bug can have at most ${MAX_ATTACHMENTS_PER_BUG} attachments`, 422);
    }

    await PlanLimitsService.Instance.assertCanAdd(actor, actor.organizationId, "storage_gb", files.reduce((n, f) => n + (f.size || 0), 0));
    const uploaded = [];
    for (const file of files) {
      // Screenshots as images; screen recordings (from the browser extension)
      // as videos, with an MP4 copy for browsers that can't play WebM;
      // documents, logs and zips as raw files.
      const mimeType = normaliseMimeType(file.originalname, file.mimetype);
      const result = mimeType.startsWith("video/")
        ? await this.storage.uploadVideo(file.buffer, { folder: CLOUDINARY_FOLDER, mp4Copy: mimeType !== "video/mp4" })
        : await this.storage.uploadFile(file.buffer, { folder: CLOUDINARY_FOLDER, fileName: file.originalname, mimeType });
      uploaded.push({
        bugId,
        fileName: file.originalname,
        fileUrl: result.url,
        filePublicId: result.publicId,
        mimeType,
        fileSizeBytes: file.size,
        uploadedById: actor.id,
      });
    }

    return this.attachmentRepo.createMany(uploaded);
  }

  async deleteAttachment(actor, bugId, attachmentId) {
    const bug = await this.bugService.getAccessible(actor, bugId);
    await this.bugService.projectService.assertCanContribute(actor, bug.projectId);

    const attachment = await this.attachmentRepo.findById(attachmentId);
    if (!attachment || attachment.bugId !== bugId) {
      throw new AppError("Attachment not found", 404);
    }

    // Remove from Cloudinary first, then drop the metadata row.
    const remove = attachment.mimeType && attachment.mimeType.startsWith("video/")
      ? this.storage.deleteVideo(attachment.filePublicId)
      : this.storage.deleteFile(attachment.filePublicId, attachment.mimeType);
    await remove.catch(() => {});
    await this.attachmentRepo.delete(attachment.id);
  }
}

module.exports = { BugAttachmentService };
