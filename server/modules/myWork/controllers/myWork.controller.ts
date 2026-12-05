// modules/myWork/controllers/myWork.controller.ts
import { MyWorkService } from "../services/myWork.service";

const { ApiResponse } = require("../../../shared/response/apiResponse");

export class MyWorkController {
  static async summary(req: any, res: any, next: any) {
    try {
      const data = await MyWorkService.Instance.summary(req.user);
      res.status(200).json(ApiResponse.ok("Your work", data));
    } catch (err) {
      next(err);
    }
  }

  static async list(req: any, res: any, next: any) {
    try {
      const { data, meta } = await MyWorkService.Instance.list(req.user, req.validated.query);
      res.status(200).json(ApiResponse.ok("Your work", data, meta));
    } catch (err) {
      next(err);
    }
  }
}
