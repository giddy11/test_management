// modules/chatAgent/routes/chatAgent.routes.ts — /api/v1/chat-agent
// The VS Code extension's AI chat: one agent step per request. The caller's
// role in the project decides the rest (see ChatAgentService).
import { ChatAgentController } from "../controllers/chatAgent.controller";
import { chatAgentStepRequestSchema } from "../validators/chatAgent.schema";

const router = require("express").Router();
const { validate } = require("../../../shared/middleware/validate.middleware");
const { authMiddleware } = require("../../../shared/middleware/auth.middleware");
const { requirePermission } = require("../../../shared/access/can");
const { buildLimiter } = require("../../../shared/middleware/rateLimiter.middleware");

// One answer takes many steps, so the chat has its own allowance rather than
// the shared AI limiter.
const stepLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  max: 300,
  message: "The AI chat has made a lot of requests. Please wait a few minutes and try again.",
  keyGenerator: (req: any) => (req.user?.id ? `chat-agent:${req.user.id}` : `chat-agent-ip:${req.ip}`),
});

router.post("/step", authMiddleware, requirePermission("ai.use"), stepLimiter, validate(chatAgentStepRequestSchema), ChatAgentController.step);

module.exports = router;
