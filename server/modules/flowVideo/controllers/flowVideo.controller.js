// modules/flowVideo/controllers/flowVideo.controller.js
const { FlowVideoService } = require("../services/flowVideo.service");
const { ApiResponse } = require("../../../shared/response/apiResponse");
const { FlowVideoUserFlowService } = require("../services/flowVideoUserFlow.service");
const { FlowVideoShotService } = require("../services/flowVideoShot.service");
const { FlowVideoTranscriptCleanService } = require("../services/flowVideoTranscriptClean.service");
const { FlowVideoNarrationService } = require("../services/flowVideoNarration.service");
const {
  toNarrationResponse,
  toFlowVideoResponse,
  toFlowVideoLinkResponse,
  toFlowVideoShotResponse,
  toFlowVideoTranscriptResponse,
  toFlowVideoUserFlowResponse,
} = require("../dto/flowVideo.dto");

class FlowVideoController {
  static async list(req, res, next) {
    try {
      const items = await FlowVideoService.Instance.list(req.user, req.validated.query.projectId);
      res.status(200).json(ApiResponse.ok("Flow videos fetched", items.map(toFlowVideoResponse)));
    } catch (err) {
      next(err);
    }
  }

  static async create(req, res, next) {
    try {
      // req.file is the buffer multer kept in memory, never a disk path.
      const created = await FlowVideoService.Instance.create(req.user, req.validated.body, req.file);
      res.status(201).json(ApiResponse.created("Video shared", toFlowVideoResponse(created)));
    } catch (err) {
      next(err);
    }
  }

  static async update(req, res, next) {
    try {
      const updated = await FlowVideoService.Instance.update(req.user, req.validated.params.id, req.validated.body);
      res.status(200).json(ApiResponse.ok("Video updated", toFlowVideoResponse(updated)));
    } catch (err) {
      next(err);
    }
  }

  // What the video says, as text (the list only says whether there is one).
  static async transcript(req, res, next) {
    try {
      const text = await FlowVideoService.Instance.getTranscript(req.user, req.validated.params.id);
      res.status(200).json(ApiResponse.ok("Transcript fetched", toFlowVideoTranscriptResponse(text)));
    } catch (err) {
      next(err);
    }
  }

  // "Clean up with AI": the transcript tidied (nothing is saved; the person keeps it by saving).
  static async cleanTranscript(req, res, next) {
    try {
      const { provider, model, creditsCharged, ...cleaned } = await FlowVideoTranscriptCleanService.Instance.clean(req.user, req.validated.body);
      res.status(200).json(ApiResponse.ok("Transcript cleaned up", { ...cleaned, provider, model, creditsCharged }));
    } catch (err) {
      next(err);
    }
  }

  // The user flow the AI wrote from the transcript, if there is one.
  static async userFlow(req, res, next) {
    try {
      const flow = await FlowVideoUserFlowService.Instance.get(req.user, req.validated.params.id);
      res.status(200).json(ApiResponse.ok("User flow fetched", toFlowVideoUserFlowResponse(flow)));
    } catch (err) {
      next(err);
    }
  }

  // "Generate user flow": writes it from the transcript (replacing an earlier one).
  static async generateUserFlow(req, res, next) {
    try {
      const { userFlow, provider, model, creditsCharged } = await FlowVideoUserFlowService.Instance.generate(req.user, req.validated.params.id);
      res.status(200).json(ApiResponse.ok("User flow written", toFlowVideoUserFlowResponse(userFlow, { provider, model, creditsCharged })));
    } catch (err) {
      next(err);
    }
  }

  // The user flow, edited by hand (the whole flow, replaced).
  static async updateUserFlow(req, res, next) {
    try {
      const flow = await FlowVideoUserFlowService.Instance.update(req.user, req.validated.params.id, req.validated.body);
      res.status(200).json(ApiResponse.ok("User flow saved", toFlowVideoUserFlowResponse(flow)));
    } catch (err) {
      next(err);
    }
  }

  // "Create testing guide": the flow as a draft testing guide in the video's project.
  static async createGuideFromUserFlow(req, res, next) {
    try {
      const guide = await FlowVideoUserFlowService.Instance.toTestingGuide(req.user, req.validated.params.id);
      res.status(201).json(ApiResponse.ok("Testing guide created", guide));
    } catch (err) {
      next(err);
    }
  }

  // The voices a video can be narrated in.
  static async narrationVoices(req, res, next) {
    try {
      res.status(200).json(ApiResponse.ok("Voices fetched", FlowVideoNarrationService.Instance.voices()));
    } catch (err) {
      next(err);
    }
  }

  // The AI narrations the video has, finished or being recorded.
  static async narrations(req, res, next) {
    try {
      const list = await FlowVideoNarrationService.Instance.list(req.user, req.validated.params.id);
      res.status(200).json(ApiResponse.ok("Narrations fetched", list.map(toNarrationResponse)));
    } catch (err) {
      next(err);
    }
  }

  // Starts recording the transcript in a voice: answered at once, the work carries on (list shows how far).
  static async createNarration(req, res, next) {
    try {
      const started = await FlowVideoNarrationService.Instance.create(req.user, req.validated.params.id, req.validated.body);
      res.status(202).json(ApiResponse.ok("Recording the voice", toNarrationResponse(started)));
    } catch (err) {
      next(err);
    }
  }

  static async removeNarration(req, res, next) {
    try {
      const { id, narrationId } = req.validated.params;
      await FlowVideoNarrationService.Instance.remove(req.user, id, narrationId);
      res.status(200).json(ApiResponse.ok("Narration deleted", null));
    } catch (err) {
      next(err);
    }
  }

  // The screenshots taken at each click while the video was recorded.
  static async shots(req, res, next) {
    try {
      const shots = await FlowVideoShotService.Instance.list(req.user, req.validated.params.id);
      res.status(200).json(ApiResponse.ok("Screenshots fetched", shots.map(toFlowVideoShotResponse)));
    } catch (err) {
      next(err);
    }
  }

  // multipart/form-data: the pictures as "shots" files (req.files, in memory) and what each shows in "meta".
  static async addShots(req, res, next) {
    try {
      const created = await FlowVideoShotService.Instance.add(req.user, req.validated.params.id, req.validated.body.meta, req.files);
      res.status(201).json(ApiResponse.created("Screenshots added", created.map(toFlowVideoShotResponse)));
    } catch (err) {
      next(err);
    }
  }

  static async updateShot(req, res, next) {
    try {
      const { id, shotId } = req.validated.params;
      const shot = await FlowVideoShotService.Instance.update(req.user, id, shotId, req.validated.body);
      res.status(200).json(ApiResponse.ok("Screenshot updated", toFlowVideoShotResponse(shot)));
    } catch (err) {
      next(err);
    }
  }

  static async removeShot(req, res, next) {
    try {
      const { id, shotId } = req.validated.params;
      await FlowVideoShotService.Instance.remove(req.user, id, shotId);
      res.status(200).json(ApiResponse.ok("Screenshot deleted", null));
    } catch (err) {
      next(err);
    }
  }

  static async removeUserFlow(req, res, next) {
    try {
      await FlowVideoUserFlowService.Instance.remove(req.user, req.validated.params.id);
      res.status(200).json(ApiResponse.ok("User flow removed", null));
    } catch (err) {
      next(err);
    }
  }

  static async move(req, res, next) {
    try {
      const moved = await FlowVideoService.Instance.move(req.user, req.validated.params.id, req.validated.body);
      res.status(200).json(ApiResponse.ok("Video moved", toFlowVideoResponse(moved)));
    } catch (err) {
      next(err);
    }
  }

  // The videos on one bug, feature request or ticket.
  static async linked(req, res, next) {
    try {
      const items = await FlowVideoService.Instance.listForItem(req.user, req.validated.query);
      res.status(200).json(ApiResponse.ok("Flow videos fetched", items.map(toFlowVideoResponse)));
    } catch (err) {
      next(err);
    }
  }

  static async addLink(req, res, next) {
    try {
      const link = await FlowVideoService.Instance.addLink(req.user, req.validated.params.id, req.validated.body);
      res.status(201).json(ApiResponse.created("Video linked", toFlowVideoLinkResponse(link)));
    } catch (err) {
      next(err);
    }
  }

  static async removeLink(req, res, next) {
    try {
      const { id, linkId } = req.validated.params;
      await FlowVideoService.Instance.removeLink(req.user, id, linkId);
      res.status(200).json(ApiResponse.ok("Link removed", null));
    } catch (err) {
      next(err);
    }
  }

  // Several of a project's videos at once: { deleted, skipped }.
  static async removeMany(req, res, next) {
    try {
      const { projectId, ids } = req.validated.body;
      const result = await FlowVideoService.Instance.removeMany(req.user, projectId, ids);
      res.status(200).json(ApiResponse.ok("Videos deleted", result));
    } catch (err) {
      next(err);
    }
  }

  static async remove(req, res, next) {
    try {
      await FlowVideoService.Instance.remove(req.user, req.validated.params.id);
      res.status(200).json(ApiResponse.ok("Video deleted", null));
    } catch (err) {
      next(err);
    }
  }
}

module.exports = { FlowVideoController };
