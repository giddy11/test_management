// modules/featureAgent/controllers/featureAgent.controller.ts
import { FeatureAgentService } from "../services/featureAgent.service";

const { ApiResponse } = require("../../../shared/response/apiResponse");

export class FeatureAgentController {
  static async step(req: any, res: any, next: any) {
    try {
      const data = await FeatureAgentService.Instance.step(req.user, req.validated.body);
      res.status(200).json(ApiResponse.ok("Next step", data));
    } catch (err) {
      next(err);
    }
  }

  static async record(req: any, res: any, next: any) {
    try {
      const data = await FeatureAgentService.Instance.record(req.user, req.validated.params.featureRequestId, req.validated.body);
      res.status(201).json(ApiResponse.created("Analysis recorded", data));
    } catch (err) {
      next(err);
    }
  }

  static async history(req: any, res: any, next: any) {
    try {
      const data = await FeatureAgentService.Instance.history(req.user, req.validated.params.featureRequestId, req.validated.query.limit);
      res.status(200).json(ApiResponse.ok("Feature analyses", data));
    } catch (err) {
      next(err);
    }
  }

  static async latest(req: any, res: any, next: any) {
    try {
      const data = await FeatureAgentService.Instance.latestForProject(req.user, req.validated.query.projectId);
      res.status(200).json(ApiResponse.ok("Latest feature analyses", data));
    } catch (err) {
      next(err);
    }
  }
}
