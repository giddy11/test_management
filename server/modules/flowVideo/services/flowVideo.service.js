// modules/flowVideo/services/flowVideo.service.js
// Flow videos: screen recordings of someone doing a flow, shared from the
// browser extension to a project. Anyone with access to the project can watch
// them; those who take part in it can share one; the sharer or the project's
// team lead (or an administrator) can edit or delete it.
//
// A video can be linked to the bugs, feature requests and tickets it shows. The
// access rules are the ones for links between tickets: anyone who can open the
// project sees the links, anyone who can contribute adds one, and whoever added
// it (or the team lead) takes it off. A link only counts while the video and the
// item are in the same project.
const { FlowVideoRepository } = require("../repositories/flowVideo.repository");
const { FlowVideoLinkRepository } = require("../repositories/flowVideoLink.repository");
const { TicketLinkRepository } = require("../../ticketLink/repositories/ticketLink.repository");
const { referenceCodeFor } = require("../../ticketLink/dto/ticketLink.dto");
const { ProjectService } = require("../../project/services/project.service");
const { FlowVideoShotRepository } = require("../repositories/flowVideoShot.repository");
const { FlowVideoNarrationRepository } = require("../repositories/flowVideoNarration.repository");
const { StorageService } = require("../../../shared/services/storage.service");
const { AppError } = require("../../../shared/errors/AppError");
const { PlanLimitsService } = require("../../subscription/services/planLimits.service");
const { ActivityService } = require("../../activity/services/activity.service");

const CLOUDINARY_FOLDER = "testmate/flow-videos";
// A project keeps this many; the list is for guides worth watching.
const MAX_PER_PROJECT = 100;
// How many stored files a bulk delete removes at the same time.
const STORAGE_BATCH = 5;

const itemKey = (type, id) => `${type}:${id}`;
// What the activity log calls an item.
const labelOf = (ref) => `${referenceCodeFor(ref)} "${ref.title}"`;
// A transcript as it is stored: Windows line ends made plain, trailing spaces and
// outer blank lines gone. Nothing left of it (or nothing given) is no transcript.
const cleanTranscript = (text) => {
  const cleaned = String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .trim();
  return cleaned || null;
};
const alreadyLinked = () => new AppError("This video is already linked to that item", 409);
const isUniqueViolation = (err) => (err?.code ?? err?.driverError?.code) === "23505";

class FlowVideoService {
  static Instance = new FlowVideoService();

  constructor(
    videoRepo = FlowVideoRepository.Instance,
    projectService = ProjectService.Instance,
    storage = StorageService.Instance,
    planLimits = PlanLimitsService.Instance,
    linkRepo = FlowVideoLinkRepository.Instance,
    items = TicketLinkRepository.Instance,
    shotRepo = FlowVideoShotRepository.Instance,
    narrationRepo = FlowVideoNarrationRepository.Instance
  ) {
    // The AI narrations: their rows go with the video too, and their stored audio is deleted after.
    this.narrationRepo = narrationRepo;
    // The click screenshots: their rows go with the video (the foreign key cascades),
    // so the stored pictures are found here first and deleted after.
    this.shotRepo = shotRepo;
    this.videoRepo = videoRepo;
    this.projectService = projectService;
    this.storage = storage;
    this.planLimits = planLimits;
    this.linkRepo = linkRepo;
    // Finds the bug, feature request or ticket a link points at (and hides the
    // ones the organisation can't see: deleted, or still in a client's own queue).
    this.items = items;
  }

  async list(actor, projectId) {
    await this.projectService.getProject(actor, projectId); // access check
    return this.withLinks(await this.videoRepo.findByProject(projectId));
  }

  // The videos, each with `links`: what it is linked to that still exists, is
  // visible, and is in the video's own project.
  async withLinks(videos) {
    if (videos.length === 0) return videos;
    const rows = await this.linkRepo.findByVideoIds(videos.map((v) => v.id));
    const refs = new Map(
      (await this.items.resolveTickets(rows.map((r) => ({ type: r.itemType, id: r.itemId })))).map((r) => [itemKey(r.type, r.id), r])
    );
    const projectOf = new Map(videos.map((v) => [v.id, v.projectId]));
    const byVideo = new Map();
    for (const row of rows) {
      const ref = refs.get(itemKey(row.itemType, row.itemId));
      if (!ref || ref.projectId !== projectOf.get(row.flowVideoId)) continue;
      byVideo.set(row.flowVideoId, [...(byVideo.get(row.flowVideoId) ?? []), { ...row, ref }]);
    }
    return videos.map((v) => ({ ...v, links: byVideo.get(v.id) ?? [] }));
  }

  // ── Links ───────────────────────────────────────────────────────────────────

  // The project's videos linked to one bug, feature request or ticket, newest
  // first — what its page shows. Access is the item's project.
  async listForItem(actor, { type, id }) {
    const [ref] = await this.items.resolveTickets([{ type, id }]);
    if (!ref) throw new AppError("Item not found", 404);
    await this.projectService.getProject(actor, ref.projectId); // access check
    return this.videoRepo.findLinkedTo(type, id, ref.projectId);
  }

  // Says this video shows that bug, feature request or ticket. Returns the link.
  async addLink(actor, id, { itemType, itemId }) {
    const video = await this.videoRepo.findById(id);
    if (!video) throw new AppError("Video not found", 404);
    await this.projectService.getProject(actor, video.projectId); // access check
    // Linking is taking part in the project, like sharing a video: a read-only viewer sees links but can't add one.
    await this.projectService.assertCanContribute(actor, video.projectId);

    const [ref] = await this.items.resolveTickets([{ type: itemType, id: itemId }]);
    if (!ref) throw new AppError("That item wasn't found", 404);
    if (ref.projectId !== video.projectId) {
      throw new AppError("A video can only be linked to a bug, feature request or ticket of its own project", 422);
    }
    if (await this.linkRepo.findBetween(video.id, itemType, itemId)) throw alreadyLinked();

    let link;
    try {
      link = await this.linkRepo.create({ flowVideoId: video.id, itemType, itemId, createdById: actor.id });
    } catch (err) {
      // Two clicks at once: the unique index let only one through.
      throw isUniqueViolation(err) ? alreadyLinked() : err;
    }

    ActivityService.Instance.log(actor, {
      action: "flow_video.linked",
      summary: `Linked flow video "${video.title}" to ${labelOf(ref)}`,
      entityType: "flow_video",
      entityId: video.id,
      metadata: { projectId: video.projectId, item: { type: itemType, id: itemId } },
    });
    return { ...link, ref };
  }

  async removeLink(actor, id, linkId) {
    const video = await this.videoRepo.findById(id);
    if (!video) throw new AppError("Video not found", 404);
    await this.projectService.getProject(actor, video.projectId); // access check
    const link = await this.linkRepo.findById(linkId);
    if (!link || link.flowVideoId !== video.id) throw new AppError("Link not found", 404);
    await this.projectService.assertCanContribute(actor, video.projectId);
    if (link.createdById !== actor.id && !(await this.projectService.canManageProject(actor, video.projectId))) {
      throw new AppError("Only whoever linked this, or the project's team lead, can remove the link", 403);
    }

    await this.linkRepo.delete(link.id);

    const [ref] = await this.items.resolveTickets([{ type: link.itemType, id: link.itemId }]);
    ActivityService.Instance.log(actor, {
      action: "flow_video.unlinked",
      summary: ref
        ? `Removed the link between flow video "${video.title}" and ${labelOf(ref)}`
        : `Removed a link from flow video "${video.title}"`,
      entityType: "flow_video",
      entityId: video.id,
      metadata: { projectId: video.projectId, item: { type: link.itemType, id: link.itemId } },
    });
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
        transcript: cleanTranscript(input.transcript),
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
    if (patch.transcript !== undefined) changes.transcript = cleanTranscript(patch.transcript);
    const updated = await this.videoRepo.update(video.id, changes);
    // The row is read without the transcript; say whether it has one now, so the list can follow.
    return patch.transcript !== undefined ? { ...updated, hasTranscript: changes.transcript !== null } : updated;
  }

  // What the video says, as text (null when it has no transcript). Whoever can
  // open the project can read it, as they can watch the video.
  async getTranscript(actor, id) {
    const video = await this.videoRepo.findById(id);
    if (!video) throw new AppError("Video not found", 404);
    await this.projectService.getProject(actor, video.projectId); // access check
    return this.videoRepo.findTranscript(video.id);
  }

  // A video shared to the wrong project (typically from the Chrome extension with
  // the wrong project picked) re-filed under `projectId`. As for bugs, the actor must
  // manage BOTH projects, and both must be in their organisation. The project changes,
  // and the video's links go: they point at the old project's bugs, feature requests
  // and tickets, which the new project doesn't have. The target keeps its usual cap.
  async move(actor, id, { projectId }) {
    const video = await this.videoRepo.findById(id);
    if (!video) throw new AppError("Video not found", 404);
    if (video.projectId === projectId) throw new AppError("This video is already in that project.", 422);
    const source = await this.projectService.getProject(actor, video.projectId);
    await this.projectService.assertCanManageProject(actor, video.projectId);

    const target = await this.projectService.getProject(actor, projectId);
    if (!(await this.projectService.canManageProject(actor, projectId))) {
      throw new AppError(
        `You can only move a video to a project you manage, and you don't manage "${target.name}".`,
        403
      );
    }
    if ((await this.videoRepo.countByProject(projectId)) >= MAX_PER_PROJECT) {
      throw new AppError(`"${target.name}" already has ${MAX_PER_PROJECT} flow videos, the most a project keeps.`, 422);
    }

    const moved = await this.videoRepo.update(video.id, { projectId });
    const unlinked = await this.linkRepo.deleteByVideo(video.id);
    ActivityService.Instance.log(actor, {
      action: "flow_video.moved",
      summary: `Moved flow video "${video.title}" from project "${source.name}" to project "${target.name}"${
        unlinked ? `, removing its ${unlinked} link${unlinked === 1 ? "" : "s"}` : ""
      }`,
      entityType: "flow_video",
      entityId: video.id,
      metadata: { projectId, fromProjectId: video.projectId, unlinked },
    });
    return moved;
  }

  async remove(actor, id) {
    const video = await this.findManageable(actor, id);
    const pictures = await this.shotRepo.publicIdsByVideos([video.id]);
    const audio = await this.audioOf([video.id]);
    // Storage first, then the row: a failed delete leaves the video listed to try again.
    await this.storage.deleteVideo(video.filePublicId);
    await this.videoRepo.delete(video.id);
    await this.deletePictures(pictures);
    await this.deleteAudio(audio);
  }

  // The stored audio of these videos' AI narrations. A lookup that fails leaves the audio
  // unreferenced in storage, which is no reason to keep the video.
  async audioOf(videoIds) {
    try {
      return await this.narrationRepo.publicIdsByVideos(videoIds);
    } catch (err) {
      console.error("[flow-video] couldn't look up narration audio to delete:", err.message);
      return [];
    }
  }

  async deleteAudio(publicIds) {
    for (let i = 0; i < publicIds.length; i += STORAGE_BATCH) {
      const results = await Promise.allSettled(publicIds.slice(i, i + STORAGE_BATCH).map((id) => this.storage.deleteVideo(id)));
      const lost = results.filter((r) => r.status === "rejected").length;
      if (lost) console.error(`[flow-video] ${lost} narration track(s) couldn't be deleted from storage`);
    }
  }

  // The click screenshots' stored pictures. After the rows are gone, so a failure
  // can't leave a video listed without its pictures: it leaves pictures nobody lists.
  async deletePictures(publicIds) {
    for (let i = 0; i < publicIds.length; i += STORAGE_BATCH) {
      const results = await Promise.allSettled(publicIds.slice(i, i + STORAGE_BATCH).map((id) => this.storage.deleteImage(id)));
      const lost = results.filter((r) => r.status === "rejected").length;
      if (lost) console.error(`[flow-video] ${lost} click screenshot(s) couldn't be deleted from storage`);
    }
  }

  // Deletes several of one project's videos at once. Each goes by the rule for one:
  // its sharer, or whoever manages the project, may. The rest are skipped, and so are
  // ids that are gone or belong to another project, and a video whose stored file
  // can't be removed (it stays listed, to try again). { deleted, skipped }.
  async removeMany(actor, projectId, ids) {
    await this.projectService.getProject(actor, projectId); // access check
    const wanted = [...new Set(ids)];
    const canManage = await this.projectService.canManageProject(actor, projectId);
    const allowed = (await this.videoRepo.findInProject(projectId, wanted)).filter((v) => canManage || v.createdById === actor.id);

    // Storage first, then the rows, as for one video. A few files at a time, so a
    // hundred of them don't open a hundred requests.
    const gone = [];
    for (let i = 0; i < allowed.length; i += STORAGE_BATCH) {
      const batch = allowed.slice(i, i + STORAGE_BATCH);
      const results = await Promise.allSettled(batch.map((v) => this.storage.deleteVideo(v.filePublicId)));
      results.forEach((r, n) => r.status === "fulfilled" && gone.push(batch[n]));
    }
    const pictures = await this.shotRepo.publicIdsByVideos(gone.map((v) => v.id));
    const audio = await this.audioOf(gone.map((v) => v.id));
    await this.videoRepo.deleteMany(gone.map((v) => v.id));
    await this.deletePictures(pictures);
    await this.deleteAudio(audio);

    if (gone.length) {
      ActivityService.Instance.log(actor, {
        action: "flow_video.deleted",
        summary:
          gone.length === 1
            ? `Deleted flow video "${gone[0].title}"`
            : `Deleted ${gone.length} flow videos: ${gone.map((v) => `"${v.title}"`).join(", ").slice(0, 300)}`,
        entityType: "flow_video",
        entityId: gone[0].id,
        metadata: { projectId, videoIds: gone.map((v) => v.id) },
      });
    }
    return { deleted: gone.length, skipped: wanted.length - gone.length };
  }

  // The video, if the caller may change it: the one who shared it, or whoever
  // manages its project. `verb` is what they were trying to do, for the refusal.
  async findManageable(actor, id, verb = "change") {
    const video = await this.videoRepo.findById(id);
    if (!video) throw new AppError("Video not found", 404);
    await this.projectService.getProject(actor, video.projectId); // access check
    if (video.createdById !== actor.id && !(await this.projectService.canManageProject(actor, video.projectId))) {
      throw new AppError(`Only the person who shared this video, or the project's team lead, can ${verb} it`, 403);
    }
    return video;
  }
}

module.exports = { FlowVideoService, MAX_PER_PROJECT };
