// modules/ticketAgent/routes/ticketAgent.routes.ts — /api/v1/ticket-agent
// The VS Code extension's code diagnosis of customer tickets: agent steps, and
// the diagnoses it records on tickets (read back by the web app).
// project.read at the route; the caller's role in the ticket's project decides
// the rest (see TicketAgentService).
import { TicketAgentController } from "../controllers/ticketAgent.controller";
import {
  latestTicketDiagnosesSchema,
  recordTicketDiagnosisSchema,
  ticketAgentStepRequestSchema,
  ticketDiagnosisHistorySchema,
} from "../validators/ticketAgent.schema";

const router = require("express").Router();
const { validate } = require("../../../shared/middleware/validate.middleware");
const { authMiddleware } = require("../../../shared/middleware/auth.middleware");
const { requireProjectAccess, requirePermission } = require("../../../shared/access/can");
const { buildLimiter } = require("../../../shared/middleware/rateLimiter.middleware");

const access = requireProjectAccess("Ticket diagnoses — decided by role in the ticket's project");

// One diagnosis takes many steps, and "diagnose all" runs one per ticket, so
// the agent has its own allowance rather than the shared AI limiter.
const stepLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  max: 300,
  message: "The ticket diagnosis has made a lot of requests. Please wait a few minutes and try again.",
  keyGenerator: (req: any) => (req.user?.id ? `ticket-agent:${req.user.id}` : `ticket-agent-ip:${req.ip}`),
});

router.post(
  "/step",
  authMiddleware,
  requirePermission("ai.use"),
  stepLimiter,
  validate(ticketAgentStepRequestSchema),
  TicketAgentController.step
);
router.get("/diagnoses", authMiddleware, access, validate(latestTicketDiagnosesSchema), TicketAgentController.latest);
router.get("/tickets/:feedbackId/diagnoses", authMiddleware, access, validate(ticketDiagnosisHistorySchema), TicketAgentController.history);
router.post("/tickets/:feedbackId/diagnoses", authMiddleware, access, validate(recordTicketDiagnosisSchema), TicketAgentController.record);

module.exports = router;
