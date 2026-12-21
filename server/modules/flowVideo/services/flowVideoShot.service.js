// modules/flowVideo/services/flowVideoShot.service.js
// The screenshots taken at each click while a flow video was recorded (the
// browser extension does it, like Scribe), shown as steps beside the video.
//
// Whoever can open the project can see them, as they can watch the video; the
// person who shared the video, or the project's team lead, adds, rewords and
// deletes them (FlowVideoService.findManageable). The pictures are Cloudinary
// images: stored before the rows, and deleted before the rows, so a failure
// leaves nothing that can't be tried again (or, at worst, a picture nobody lists).
const { FlowVideoRepository } = require("../repositories/flowVideo.repository");
const { FlowVideoShotRepository } = require("../repositories/flowVideoShot.repository");
const { FlowVideoService } = require("./flowVideo.service");
const { ProjectService } = require("../../project/services/project.service");
const { StorageService } = require("../../../shared/services/storage.service");
const { PlanLimitsService } = require("../../subscription/services/planLimits.service");
const { ActivityService } = require("../../activity/services/activity.service");
const { AppError } = require("../../../shared/errors/AppError");

const CLOUDINARY_FOLDER = "testmate/flow-video-shots";
// A guide with more steps than this is a film, not a guide.
const MAX_SHOTS = 100;
// The most one request carries (the extension sends its pictures a few at a time).
const MAX_BATCH = 8;
// Pictures stored at the same time.
const PARALLEL = 3;
// The longest side a stored picture keeps, in pixels. The extension sends about 1280.
const MAX_DIMENSION = 1600;

// The address of a page without what can follow its path: a query string or a
// fragment can hold a token.
function cleanPageUrl(raw) {
  try {
    const url = new URL(String(raw));
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return (url.origin + url.pathname).slice(0, 500);
  } catch {
    return null;
  }
}

class FlowVideoShotService {
  static Instance = new FlowVideoShotService();

  constructor(
    shots = FlowVideoShotRepository.Instance,
    videos = FlowVideoService.Instance,
    videoRepo = FlowVideoRepository.Instance,
    projectService = ProjectService.Instance,
    storage = StorageService.Instance,
    planLimits = PlanLimitsService.Instance
  ) {
    this.shots = shots;
    this.videos = videos;
    this.videoRepo = videoRepo;
    this.projectService = projectService;
    this.storage = storage;
    this.planLimits = planLimits;
  }

  // The video's screenshots in the order they happened. Anyone who can open the project.
  async list(actor, videoId) {
    const video = await this.videoRepo.findById(videoId);
    if (!video) throw new AppError("Video not found", 404);
    await this.projectService.getProject(actor, video.projectId); // access check
    return this.shots.findByVideo(video.id);
  }

  // Adds pictures: `files` are multer memory files, `metas` what each one shows,
  // in the same order. All or none: when one can't be stored the ones that were
  // are taken off again.
  async add(actor, videoId, metas, files) {
    const video = await this.videos.findManageable(actor, videoId, "add screenshots to");
    if (!files || files.length === 0) throw new AppError("No screenshots provided", 400);
    if (files.length !== metas.length) throw new AppError("Each screenshot needs its details (time, position, label)", 422);
    if (files.length > MAX_BATCH) throw new AppError(`Send at most ${MAX_BATCH} screenshots at a time`, 422);

    const have = await this.shots.countByVideo(video.id);
    if (have + files.length > MAX_SHOTS) {
      throw new AppError(`A video keeps at most ${MAX_SHOTS} screenshots${have ? ` (this one has ${have})` : ""}.`, 422);
    }
    await this.planLimits.assertCanAdd(actor, actor.organizationId, "storage_gb", files.reduce((sum, f) => sum + (f.size || 0), 0));

    const stored = new Array(files.length).fill(null);
    let failed = null;
    for (let i = 0; i < files.length && !failed; i += PARALLEL) {
      const batch = files.slice(i, i + PARALLEL);
      const results = await Promise.allSettled(batch.map((f) => this.storage.uploadImage(f.buffer, { folder: CLOUDINARY_FOLDER, maxDimension: MAX_DIMENSION })));
      results.forEach((r, n) => {
        if (r.status === "fulfilled") stored[i + n] = r.value;
        else failed ??= r.reason;
      });
    }
    if (failed) {
      await this.discard(stored);
      throw failed;
    }

    try {
      const created = await this.shots.createMany(
        stored.map((image, i) => ({
          flowVideoId: video.id,
          atMs: metas[i].atMs,
          imageUrl: image.url,
          imagePublicId: image.publicId,
          width: image.width ?? 0,
          height: image.height ?? 0,
          bytes: image.bytes ?? files[i].size ?? 0,
          clickX: metas[i].x ?? null,
          clickY: metas[i].y ?? null,
          label: metas[i].label ?? "",
          pageUrl: metas[i].pageUrl ? cleanPageUrl(metas[i].pageUrl) : null,
        }))
      );
      ActivityService.Instance.log(actor, {
        action: "flow_video.shots_added",
        summary: `Added ${created.length} click screenshot${created.length === 1 ? "" : "s"} to flow video "${video.title}"`,
        entityType: "flow_video",
        entityId: video.id,
        metadata: { projectId: video.projectId, count: created.length },
      });
      return created.sort((a, b) => a.atMs - b.atMs);
    } catch (err) {
      // No rows, so nothing would ever delete the stored pictures.
      await this.discard(stored);
      throw err;
    }
  }

  // Rewords a step ("Click “Save”" → "Save the project").
  async update(actor, videoId, shotId, { label }) {
    const video = await this.videos.findManageable(actor, videoId, "change the screenshots of");
    const shot = await this.shots.findOne(video.id, shotId);
    if (!shot) throw new AppError("Screenshot not found", 404);
    return this.shots.update(shot.id, { label });
  }

  async remove(actor, videoId, shotId) {
    const video = await this.videos.findManageable(actor, videoId, "delete the screenshots of");
    const shot = await this.shots.findOne(video.id, shotId);
    if (!shot) throw new AppError("Screenshot not found", 404);
    // The picture first, then the row: a failed delete leaves the step listed to try again.
    await this.storage.deleteImage(shot.imagePublicId);
    await this.shots.delete(shot.id);
  }

  // Takes pictures that were stored off again; one that won't go is left, not fatal.
  async discard(stored) {
    await Promise.allSettled(stored.filter(Boolean).map((image) => this.storage.deleteImage(image.publicId)));
  }
}

module.exports = { FlowVideoShotService, MAX_SHOTS, MAX_BATCH, cleanPageUrl };
