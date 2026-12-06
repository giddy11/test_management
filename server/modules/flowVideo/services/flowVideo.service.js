// modules/flowVideo/services/flowVideo.service.js
// Flow videos: screen recordings of someone doing a flow, shared from the
// browser extension to a project. Anyone with access to the project can watch
// them; those who take part in it can share one; the sharer or the project's
// team lead (or an administrator) can edit or delete it.
const { FlowVideoRepository } = require("../repositories/flowVideo.repository");
const { ProjectService } = require("../../project/services/project.service");
const { StorageService } = require("../../../shared/services/storage.service");
const { AppError } = require("../../../shared/errors/AppError");
const { PlanLimitsService } = require("../../subscription/services/planLimits.service");

const CLOUDINARY_FOLDER = "testmate/flow-videos";
// A project keeps this many; the list is for guides worth watching.
const MAX_PER_PROJECT = 100;

class FlowVideoService {
  static Instance = new FlowVideoService();

  constructor(
    videoRepo = FlowVideoRepository.Instance,
    projectService = ProjectService.Instance,
    storage = StorageService.Instance,
    planLimits = PlanLimitsService.Instance
  ) {
    this.videoRepo = videoRepo;
    this.projectService = projectService;
    this.storage = storage;
    this.planLimits = planLimits;
  }

  async list(actor, projectId) {
    await this.projectService.getProject(actor, projectId); // access check
    return this.videoRepo.findByProject(projectId);
  }

  // file: a multer memory file { buffer, originalname, mimetype, size }
  async create(actor, input, file) {
    const project = await this.projectService.getProject(actor, input.projectId);
    await this.projectService.assertCanContribute(actor, project.id);
    if (!file) throw new AppError("No video provided", 400);
    if ((await this.videoRepo.countByProject(project.id)) >= MAX_PER_PROJECT) {
      throw new AppError(`A project keeps at most ${MAX_PER_PROJECT} flow videos. Delete ones you no longer need.`, 422);
    }
    await this.planLimits.assertCanAdd(actor, actor.organizationId, "storage_gb", file.size || 0);

    const mimeType = String(file.mimetype || "video/webm").split(";")[0].trim().toLowerCase();
    // Not every browser plays WebM or MOV: an MP4 copy is made for those (the web app offers it second).
    const mp4Copy = mimeType !== "video/mp4";
    // And a still for the video's card in the gallery.
    const result = await this.storage.uploadVideo(file.buffer, { folder: CLOUDINARY_FOLDER, mp4Copy, poster: true });
    try {
      return await this.videoRepo.create({
        projectId: project.id,
        title: input.title,
        description: input.description || null,
        pageUrl: input.pageUrl || null,
        // What the extension measured; Cloudinary's own figure when it sent none.
        durationSeconds: input.durationSeconds ?? (Number.isFinite(result.duration) ? Math.round(result.duration) : null),
        fileName: String(file.originalname || "flow.webm").slice(0, 255),
        fileUrl: result.url,
        filePublicId: result.publicId,
        mimeType,
        fileSizeBytes: file.size,
        createdById: actor.id,
      });
    } catch (err) {
      // No row, so nothing would ever delete the stored file.
      await this.storage.deleteVideo(result.publicId).catch(() => {});
      throw err;
    }
  }

  async update(actor, id, patch) {
    const video = await this.findManageable(actor, id);
    const changes = {};
    if (patch.title !== undefined) changes.title = patch.title;
    if (patch.description !== undefined) changes.description = patch.description || null;
    return this.videoRepo.update(video.id, changes);
  }

  async remove(actor, id) {
    const video = await this.findManageable(actor, id);
    // Storage first, then the row: a failed delete leaves the video listed to try again.
    await this.storage.deleteVideo(video.filePublicId);
    await this.videoRepo.delete(video.id);
  }

  // The video, if the caller may change it: the one who shared it, or whoever
  // manages its project.
  async findManageable(actor, id) {
    const video = await this.videoRepo.findById(id);
    if (!video) throw new AppError("Video not found", 404);
    await this.projectService.getProject(actor, video.projectId); // access check
    if (video.createdById !== actor.id && !(await this.projectService.canManageProject(actor, video.projectId))) {
      throw new AppError("Only the person who shared this video, or the project's team lead, can change it", 403);
    }
    return video;
  }
}

module.exports = { FlowVideoService, MAX_PER_PROJECT };
