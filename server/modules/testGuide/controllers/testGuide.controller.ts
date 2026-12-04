// modules/testGuide/controllers/testGuide.controller.ts
import { TestGuideService } from "../services/testGuide.service";
import { GuideAgentService } from "../services/guideAgent.service";

const { ApiResponse } = require("../../../shared/response/apiResponse");

export class TestGuideController {
  static async fetchAll(req: any, res: any, next: any) {
    try {
      const { data, meta } = await TestGuideService.Instance.list(req.user, req.validated.query);
      res.status(200).json(ApiResponse.ok("Testing guides", data, meta));
    } catch (err) {
      next(err);
    }
  }

  static async fetchById(req: any, res: any, next: any) {
    try {
      const data = await TestGuideService.Instance.get(req.user, req.validated.params.id);
      res.status(200).json(ApiResponse.ok("Testing guide", data));
    } catch (err) {
      next(err);
    }
  }

  static async create(req: any, res: any, next: any) {
    try {
      const data = await TestGuideService.Instance.create(req.user, req.validated.body);
      res.status(201).json(ApiResponse.created("Testing guide saved as a draft", data));
    } catch (err) {
      next(err);
    }
  }

  static async update(req: any, res: any, next: any) {
    try {
      const data = await TestGuideService.Instance.update(req.user, req.validated.params.id, req.validated.body);
      res.status(200).json(ApiResponse.ok("Testing guide updated", data));
    } catch (err) {
      next(err);
    }
  }

  static async setStatus(req: any, res: any, next: any) {
    try {
      const { status } = req.validated.body;
      const data = await TestGuideService.Instance.setStatus(req.user, req.validated.params.id, status);
      res
        .status(200)
        .json(ApiResponse.ok(status === "published" ? "Testing guide published" : "Testing guide moved to draft", data));
    } catch (err) {
      next(err);
    }
  }

  static async remove(req: any, res: any, next: any) {
    try {
      await TestGuideService.Instance.remove(req.user, req.validated.params.id);
      res.status(200).json(ApiResponse.ok("Testing guide deleted", null));
    } catch (err) {
      next(err);
    }
  }

  static async setCheck(req: any, res: any, next: any) {
    try {
      const { id, checkId } = req.validated.params;
      const data = await TestGuideService.Instance.setCheck(req.user, id, checkId, req.validated.body);
      res.status(200).json(ApiResponse.ok(data ? "Step updated" : "Step cleared", data));
    } catch (err) {
      next(err);
    }
  }

  static async linkCheck(req: any, res: any, next: any) {
    try {
      const { id, checkId } = req.validated.params;
      const data = await TestGuideService.Instance.linkCheck(req.user, id, checkId, req.validated.body);
      res.status(200).json(ApiResponse.ok("Linked", data));
    } catch (err) {
      next(err);
    }
  }

  static async progress(req: any, res: any, next: any) {
    try {
      const { page, limit } = req.validated.query;
      const { data, meta } = await TestGuideService.Instance.progress(req.user, req.validated.params.id, page, limit);
      res.status(200).json(ApiResponse.ok("Testing guide progress", data, meta));
    } catch (err) {
      next(err);
    }
  }

  // One step of the guide-writing agent (called repeatedly by the VS Code extension).
  static async agentStep(req: any, res: any, next: any) {
    try {
      const data = await GuideAgentService.Instance.step(req.user, req.validated.body);
      res.status(200).json(ApiResponse.ok("Next step", data));
    } catch (err) {
      next(err);
    }
  }
}
