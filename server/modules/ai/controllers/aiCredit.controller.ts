// modules/ai/controllers/aiCredit.controller.ts
// AI tokens: the caller's own balance and history, and the org admin's
// summary, accounts list, grants and metering switch.
import { AiCreditService } from "../services/aiCredit.service";

const { ApiResponse } = require("../../../shared/response/apiResponse");

export class AiCreditController {
  static async mine(req: any, res: any, next: any) {
    try {
      const { data, meta } = await AiCreditService.Instance.mine(req.user, req.validated.query);
      res.status(200).json(ApiResponse.ok("AI tokens", data, meta));
    } catch (err) {
      next(err);
    }
  }

  static async clearHistory(req: any, res: any, next: any) {
    try {
      const dryRun = req.validated.body.dryRun === true;
      const data = await AiCreditService.Instance.clearHistory(req.user, dryRun);
      res.status(200).json(ApiResponse.ok(dryRun ? "Entries that would be cleared" : "History cleared", data));
    } catch (err) {
      next(err);
    }
  }

  static async accounts(req: any, res: any, next: any) {
    try {
      const { data, meta } = await AiCreditService.Instance.accounts(req.user, req.validated.query);
      res.status(200).json(ApiResponse.ok("AI token balances", data, meta));
    } catch (err) {
      next(err);
    }
  }

  static async grant(req: any, res: any, next: any) {
    try {
      const data = await AiCreditService.Instance.grant(req.user, req.validated.body);
      res.status(200).json(ApiResponse.ok("Tokens updated", data));
    } catch (err) {
      next(err);
    }
  }

  static async summary(req: any, res: any, next: any) {
    try {
      const data = await AiCreditService.Instance.summary(req.user);
      res.status(200).json(ApiResponse.ok("AI token summary", data));
    } catch (err) {
      next(err);
    }
  }

  static async metering(req: any, res: any, next: any) {
    try {
      const data = await AiCreditService.Instance.metering(req.user);
      res.status(200).json(ApiResponse.ok("AI token metering", data));
    } catch (err) {
      next(err);
    }
  }

  static async setMetering(req: any, res: any, next: any) {
    try {
      const data = await AiCreditService.Instance.setMetering(req.user, req.validated.body.metered);
      res.status(200).json(ApiResponse.ok("AI token metering updated", data));
    } catch (err) {
      next(err);
    }
  }
}
