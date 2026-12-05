// modules/ticketAgent/controllers/ticketAgent.controller.ts
import { TicketAgentService } from "../services/ticketAgent.service";

const { ApiResponse } = require("../../../shared/response/apiResponse");

export class TicketAgentController {
  static async step(req: any, res: any, next: any) {
    try {
      const data = await TicketAgentService.Instance.step(req.user, req.validated.body);
      res.status(200).json(ApiResponse.ok("Next step", data));
    } catch (err) {
      next(err);
    }
  }

  static async record(req: any, res: any, next: any) {
    try {
      const data = await TicketAgentService.Instance.record(req.user, req.validated.params.feedbackId, req.validated.body);
      res.status(201).json(ApiResponse.created("Diagnosis recorded", data));
    } catch (err) {
      next(err);
    }
  }

  static async history(req: any, res: any, next: any) {
    try {
      const data = await TicketAgentService.Instance.history(req.user, req.validated.params.feedbackId, req.validated.query.limit);
      res.status(200).json(ApiResponse.ok("Ticket diagnoses", data));
    } catch (err) {
      next(err);
    }
  }

  static async latest(req: any, res: any, next: any) {
    try {
      const data = await TicketAgentService.Instance.latestForProject(req.user, req.validated.query.projectId);
      res.status(200).json(ApiResponse.ok("Latest ticket diagnoses", data));
    } catch (err) {
      next(err);
    }
  }
}
