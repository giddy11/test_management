// modules/featureAgent/routes/featureAgent.routes.ts — /api/v1/feature-agent
// The VS Code extension's Feature Fit analysis: agent steps, and the analyses
// it records on feature requests (read back by the web app).
// project.read at the route; the caller's role in the request's project
// decides the rest (see FeatureAgentService).
import { FeatureAgentController } from "../controllers/featureAgent.controller";
import {
  featureAgentStepRequestSchema,
  featureAssessmentHistorySchema,
  latestFeatureAssessmentsSchema,
  recordFeatureAssessmentSchema,
} from "../validators/featureAgent.schema";

const router = require("express").Router();
const { validate } = require("../../../shared/middleware/validate.middleware");
const { authMiddleware } = require("../../../shared/middleware/auth.middleware");
const { requireProjectAccess, requirePermission } = require("../../../shared/access/can");
const { buildLimiter } = require("../../../shared/middleware/rateLimiter.middleware");

const access = requireProjectAccess("Feature analyses — decided by role in the request's project");

// One analysis takes many steps, and "analyse all" runs one per request, so
// the agent has its own allowance rather than the shared AI limiter.
const stepLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  max: 300,
  message: "The feature analysis has made a lot of requests. Please wait a few minutes and try again.",
  keyGenerator: (req: any) => (req.user?.id ? `feature-agent:${req.user.id}` : `feature-agent-ip:${req.ip}`),
});

router.post(
  "/step",
  authMiddleware,
  requirePermission("ai.use"),
  stepLimiter,
  validate(featureAgentStepRequestSchema),
  FeatureAgentController.step
);
router.get("/assessments", authMiddleware, access, validate(latestFeatureAssessmentsSchema), FeatureAgentController.latest);
router.get(
  "/feature-requests/:featureRequestId/assessments",
  authMiddleware,
  access,
  validate(featureAssessmentHistorySchema),
  FeatureAgentController.history
);
router.post(
  "/feature-requests/:featureRequestId/assessments",
  authMiddleware,
  access,
  validate(recordFeatureAssessmentSchema),
  FeatureAgentController.record
);

module.exports = router;
