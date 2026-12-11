// modules/flowVideo/controllers/flowVideo.controller.js
const { FlowVideoService } = require("../services/flowVideo.service");
const { ApiResponse } = require("../../../shared/response/apiResponse");
const { toFlowVideoResponse, toFlowVideoLinkResponse } = require("../dto/flowVideo.dto");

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
