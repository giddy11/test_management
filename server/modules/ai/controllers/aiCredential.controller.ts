// modules/ai/controllers/aiCredential.controller.ts
// One controller for both key scopes — the organisation's keys and the
// caller's own. The route decides the scope (see keyRoutes in ai.routes.ts).
import { AiCredentialService, type AiKeyScope } from "../services/aiCredential.service";

const { ApiResponse } = require("../../../shared/response/apiResponse");

type Handler = (req: any, res: any, next: any) => Promise<void>;

export function aiCredentialController(scope: AiKeyScope, service = AiCredentialService.Instance) {
  const handle =
    (fn: (req: any) => Promise<{ message: string; data?: unknown }>): Handler =>
    async (req, res, next) => {
      try {
        const { message, data } = await fn(req);
        res.status(200).json(ApiResponse.ok(message, data ?? null));
      } catch (err) {
        next(err);
      }
    };

  return {
    list: handle(async (req) => ({
      message: "AI keys",
      data: await service.list(req.user, scope),
    })),

    keyUsage: handle(async (req) => ({
      message: "AI key usage",
      data: { usage: await service.keyUsage(req.user, scope, req.validated.query.since) },
    })),

    models: handle(async (req) => ({
      message: "Models",
      data: { models: await service.models(req.user, scope, req.validated.body) },
    })),

    savedModels: handle(async (req) => ({
      message: "Models",
      data: { models: await service.savedModels(req.user, scope, req.validated.params.id, req.validated.body) },
    })),

    add: handle(async (req) => ({
      message: "AI key saved",
      data: await service.add(req.user, scope, req.validated.body),
    })),

    update: handle(async (req) => ({
      message: "AI key saved",
      data: await service.update(req.user, scope, req.validated.params.id, req.validated.body),
    })),

    setModel: handle(async (req) => ({
      message: "Model switched",
      data: await service.setModel(req.user, scope, req.validated.params.id, req.validated.body.model),
    })),

    setFavoriteModels: handle(async (req) => {
      await service.setFavoriteModels(req.user, scope, req.validated.params.id, req.validated.body.models);
      return { message: "Favourite models saved" };
    }),

    activate: handle(async (req) => {
      await service.activate(req.user, scope, req.validated.params.id);
      return { message: "AI key in use" };
    }),

    remove: handle(async (req) => {
      await service.remove(req.user, scope, req.validated.params.id);
      return { message: "AI key removed" };
    }),

    setFeatureModel: handle(async (req) => {
      await service.setFeatureModel(req.user, scope, req.validated.params.feature, req.validated.body);
      return { message: "Model set for this feature" };
    }),

    clearFeatureModel: handle(async (req) => {
      await service.setFeatureModel(req.user, scope, req.validated.params.feature, null);
      return { message: "Feature uses the key in use" };
    }),
  };
}
