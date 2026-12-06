// modules/chatAgent/controllers/chatAgent.controller.ts
import { ChatAgentService } from "../services/chatAgent.service";

const { ApiResponse } = require("../../../shared/response/apiResponse");

export class ChatAgentController {
  static async step(req: any, res: any, next: any) {
    try {
      const data = await ChatAgentService.Instance.step(req.user, req.validated.body);
      res.status(200).json(ApiResponse.ok("Next step", data));
    } catch (err) {
      next(err);
    }
  }
}
