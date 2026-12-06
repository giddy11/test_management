// modules/bugAgent/controllers/bugAgent.controller.ts
import { BugAgentService } from "../services/bugAgent.service";

const { ApiResponse } = require("../../../shared/response/apiResponse");

export class BugAgentController {
  static async step(req: any, res: any, next: any) {
    try {
      const data = await BugAgentService.Instance.step(req.user, req.validated.body);
      res.status(200).json(ApiResponse.ok("Next step", data));
    } catch (err) {
      next(err);
    }
  }

  static async record(req: any, res: any, next: any) {
    try {
      const data = await BugAgentService.Instance.record(req.user, req.validated.params.bugId, req.validated.body);
      res.status(201).json(ApiResponse.created("Check recorded", data));
    } catch (err) {
      next(err);
    }
  }

  static async history(req: any, res: any, next: any) {
    try {
      const data = await BugAgentService.Instance.history(req.user, req.validated.params.bugId, req.validated.query.limit);
      res.status(200).json(ApiResponse.ok("Checks in code", data));
    } catch (err) {
      next(err);
    }
  }

  static async testCase(req: any, res: any, next: any) {
    try {
      const data = await BugAgentService.Instance.testCaseInfo(req.user, req.validated.params.bugId);
      res.status(200).json(ApiResponse.ok("The bug's test case", data));
    } catch (err) {
      next(err);
    }
  }

  static async saveTestCase(req: any, res: any, next: any) {
    try {
      const data = await BugAgentService.Instance.saveTestCase(req.user, req.validated.params.bugId, req.validated.body);
      res.status(201).json(ApiResponse.created("Test case saved", data));
    } catch (err) {
      next(err);
    }
  }

  static async latest(req: any, res: any, next: any) {
    try {
      const data = await BugAgentService.Instance.latestForProject(req.user, req.validated.query.projectId);
      res.status(200).json(ApiResponse.ok("Latest checks in code", data));
    } catch (err) {
      next(err);
    }
  }
}
