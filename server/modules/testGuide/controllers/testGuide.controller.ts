// modules/testGuide/controllers/testGuide.controller.ts
import { ReadinessService } from "../services/readiness.service";
import { GuideFromSpecService } from "../services/guideFromSpec.service";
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

  static async guidesForBug(req: any, res: any, next: any) {
    try {
      const { projectId, bugId } = req.validated.query;
      const data = await TestGuideService.Instance.guidesForBug(req.user, projectId, bugId);
      res.status(200).json(ApiResponse.ok("Testing guides for this bug", data));
    } catch (err) {
      next(err);
    }
  }

  static async addRegressionCheck(req: any, res: any, next: any) {
    try {
      const data = await TestGuideService.Instance.addRegressionCheck(req.user, req.validated.params.id, req.validated.body.bugId);
      res.status(200).json(ApiResponse.ok("Retest step added", data));
    } catch (err) {
      next(err);
    }
  }

  static async readiness(req: any, res: any, next: any) {
    try {
      const data = await ReadinessService.Instance.get(req.user, req.validated.query.projectId);
      res.status(200).json(ApiResponse.ok("Release readiness", data));
    } catch (err) {
      next(err);
    }
  }

  static async readinessSummary(req: any, res: any, next: any) {
    try {
      const data = await ReadinessService.Instance.summary(req.user, req.validated.body.projectId);
      res.status(200).json(ApiResponse.ok("Release readiness summary", data));
    } catch (err) {
      next(err);
    }
  }

  static async fromSpec(req: any, res: any, next: any) {
    try {
      const data = await GuideFromSpecService.Instance.generate(req.user, req.validated.body);
      res.status(201).json(ApiResponse.created("Testing guide written as a draft", data));
    } catch (err) {
      next(err);
    }
  }

  static async reportDrift(req: any, res: any, next: any) {
    try {
      const data = await TestGuideService.Instance.reportDrift(req.user, req.validated.params.id, req.validated.body);
      res.status(200).json(ApiResponse.ok("Code changes recorded", data));
    } catch (err) {
      next(err);
    }
  }

  static async removeMany(req: any, res: any, next: any) {
    try {
      const { projectId, ids } = req.validated.body;
      const data = await TestGuideService.Instance.removeMany(req.user, projectId, ids);
      res.status(200).json(ApiResponse.ok("Testing guides deleted", data));
    } catch (err) {
      next(err);
    }
  }

  static async setStatusMany(req: any, res: any, next: any) {
    try {
      const { projectId, ids, status } = req.validated.body;
      const data = await TestGuideService.Instance.setStatusMany(req.user, projectId, ids, status);
      res
        .status(200)
        .json(ApiResponse.ok(status === "published" ? "Testing guides published" : "Testing guides moved to draft", data));
    } catch (err) {
      next(err);
    }
  }

  static async assign(req: any, res: any, next: any) {
    try {
      const data = await TestGuideService.Instance.assign(req.user, req.validated.params.id, req.validated.body);
      res.status(200).json(ApiResponse.ok("Testers updated", data));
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
