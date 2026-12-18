// modules/flowVideo/controllers/flowVideoShare.controller.js
// Sharing a flow video with people outside the organisation: the sharer's side
// (signed in) and the page their link opens (no account).
const { FlowVideoShareService, watchUrl } = require("../services/flowVideoShare.service");
const { ApiResponse } = require("../../../shared/response/apiResponse");
const { toFlowVideoSharingResponse, toPublicFlowVideoResponse } = require("../dto/flowVideo.dto");

const sharingOf = (state) => toFlowVideoSharingResponse(state, watchUrl);

class FlowVideoShareController {
  static async get(req, res, next) {
    try {
      const state = await FlowVideoShareService.Instance.getSharing(req.user, req.validated.params.id);
      res.status(200).json(ApiResponse.ok("Sharing fetched", sharingOf(state)));
    } catch (err) {
      next(err);
    }
  }

  static async setLinkAccess(req, res, next) {
    try {
      const { id } = req.validated.params;
      const state = await FlowVideoShareService.Instance.setLinkAccess(req.user, id, req.validated.body.access);
      res.status(200).json(ApiResponse.ok("Link access updated", sharingOf(state)));
    } catch (err) {
      next(err);
    }
  }

  // { ...sharing, results: [{ email, emailed }] }
  static async invite(req, res, next) {
    try {
      const state = await FlowVideoShareService.Instance.invite(req.user, req.validated.params.id, req.validated.body);
      res.status(200).json(ApiResponse.ok("Video shared", { ...sharingOf(state), results: state.results }));
    } catch (err) {
      next(err);
    }
  }

  static async resend(req, res, next) {
    try {
      const { id, inviteId } = req.validated.params;
      const emailed = await FlowVideoShareService.Instance.resend(req.user, id, inviteId);
      res.status(200).json(ApiResponse.ok(emailed ? "Email sent" : "The email couldn't be sent", { emailed }));
    } catch (err) {
      next(err);
    }
  }

  static async removeInvite(req, res, next) {
    try {
      const { id, inviteId } = req.validated.params;
      const state = await FlowVideoShareService.Instance.removeInvite(req.user, id, inviteId);
      res.status(200).json(ApiResponse.ok("Access removed", sharingOf(state)));
    } catch (err) {
      next(err);
    }
  }

  // Public: what a share link opens. Not cached, not indexed, and not passed on
  // in a Referer header: the address holds the key.
  static async watch(req, res, next) {
    try {
      const opened = await FlowVideoShareService.Instance.open(req.validated.params.token);
      res.set({
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex, nofollow",
        "Referrer-Policy": "no-referrer",
      });
      res.status(200).json(ApiResponse.ok("Video fetched", toPublicFlowVideoResponse(opened)));
    } catch (err) {
      next(err);
    }
  }
}

module.exports = { FlowVideoShareController };
