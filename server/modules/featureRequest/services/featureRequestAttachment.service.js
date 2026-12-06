// modules/featureRequest/services/featureRequestAttachment.service.js
const {
  FeatureRequestAttachmentRepository,
} = require("../repositories/featureRequestAttachment.repository");
const { FeatureRequestService } = require("./featureRequest.service");
const { StorageService } = require("../../../shared/services/storage.service");
const { AppError } = require("../../../shared/errors/AppError");
const { normaliseMimeType } = require("../../../shared/middleware/upload.middleware");
const { PlanLimitsService } = require("../../subscription/services/planLimits.service");

const MAX_ATTACHMENTS_PER_REQUEST = 10;
const CLOUDINARY_FOLDER = "testmate/feature-requests";

class FeatureRequestAttachmentService {
  static Instance = new FeatureRequestAttachmentService();

  constructor(
    attachmentRepo = FeatureRequestAttachmentRepository.Instance,
    featureRequestService = FeatureRequestService.Instance,
    storage = StorageService.Instance
  ) {
    this.attachmentRepo = attachmentRepo;
    this.featureRequestService = featureRequestService;
    this.storage = storage;
  }

  async listAttachments(actor, featureRequestId) {
    await this.featureRequestService.getAccessible(actor, featureRequestId); // access check
    return this.attachmentRepo.findByFeatureRequest(featureRequestId);
  }

  // The bytes of one attachment, for the web app to open itself: the storage
  // account can block public links to PDFs and zips, so the server reads the
  // file (StorageService.readFile) after the same access check as the list.
  async readAttachment(actor, featureRequestId, attachmentId) {
    await this.featureRequestService.getAccessible(actor, featureRequestId);
    const attachment = await this.attachmentRepo.findById(attachmentId);
    if (!attachment || attachment.featureRequestId !== featureRequestId) {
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
  async uploadAttachments(actor, featureRequestId, files) {
    const fr = await this.featureRequestService.getAccessible(actor, featureRequestId);
    await this.featureRequestService.projectService.assertCanContribute(actor, fr.projectId);

    if (!files || files.length === 0) {
      throw new AppError("No files provided", 400);
    }

    const existing = await this.attachmentRepo.countByFeatureRequest(featureRequestId);
    if (existing + files.length > MAX_ATTACHMENTS_PER_REQUEST) {
      throw new AppError(
        `A feature request can have at most ${MAX_ATTACHMENTS_PER_REQUEST} attachments`,
        422
      );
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
        featureRequestId,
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

  async deleteAttachment(actor, featureRequestId, attachmentId) {
    const fr = await this.featureRequestService.getAccessible(actor, featureRequestId);
    await this.featureRequestService.projectService.assertCanContribute(actor, fr.projectId);

    const attachment = await this.attachmentRepo.findById(attachmentId);
    if (!attachment || attachment.featureRequestId !== featureRequestId) {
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

module.exports = { FeatureRequestAttachmentService };
