// modules/testGuide/routes/testGuide.routes.ts — /api/v1/test-guides
// Testing guides: step-by-step walkthroughs for testers, generated from the
// codebase by the ServiceDesk4u VS Code extension or written by hand.
// project.read at the route; the caller's role in the project decides the rest
// (see TestGuideService).
import { TestGuideController } from "../controllers/testGuide.controller";
import {
  assignGuideSchema,
  bulkDeleteGuidesSchema,
  bulkGuideStatusSchema,
  createTestGuideSchema,
  fetchProgressSchema,
  fetchTestGuidesSchema,
  idParamSchema,
  setCheckSchema,
  linkCheckSchema,
  addRegressionCheckSchema,
  guidesForBugSchema,
  readinessSchema,
  readinessSummarySchema,
  guideFromSpecSchema,
  reportDriftSchema,
  setTestGuideStatusSchema,
  updateTestGuideSchema,
} from "../validators/testGuide.schema";
import { agentStepRequestSchema } from "../validators/guideAgent.schema";

const router = require("express").Router();
const { validate } = require("../../../shared/middleware/validate.middleware");
const { authMiddleware } = require("../../../shared/middleware/auth.middleware");
const { requireProjectAccess, requirePermission } = require("../../../shared/access/can");
const { buildLimiter, aiRateLimiter } = require("../../../shared/middleware/rateLimiter.middleware");

const access = requireProjectAccess("Testing guides — decided by role in the project");

// The agent makes one request per step and a guide takes many steps, so it
// has its own allowance instead of the shared AI limiter (30 per 15 minutes).
const agentStepLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  max: 200,
  message: "The guide generator has made a lot of requests. Please wait a few minutes and try again.",
  keyGenerator: (req: any) => (req.user?.id ? `guide-agent:${req.user.id}` : `guide-agent-ip:${req.ip}`),
});

// One agent step: ai.use like every AI feature, and the caller must take part
// in the project (checked in GuideAgentService). Before "/:id" routes.
router.post(
  "/agent/step",
  authMiddleware,
  requirePermission("ai.use"),
  agentStepLimiter,
  validate(agentStepRequestSchema),
  TestGuideController.agentStep
);

// A whole guide from a spec: one large AI request, through the shared AI limiter.
router.post(
  "/from-spec",
  authMiddleware,
  requirePermission("ai.use"),
  aiRateLimiter,
  validate(guideFromSpecSchema),
  TestGuideController.fromSpec
);

router.get("/", authMiddleware, access, validate(fetchTestGuidesSchema), TestGuideController.fetchAll);
router.get("/readiness", authMiddleware, access, validate(readinessSchema), TestGuideController.readiness);
router.post(
  "/readiness/summary",
  authMiddleware,
  requirePermission("ai.use"),
  aiRateLimiter,
  validate(readinessSummarySchema),
  TestGuideController.readinessSummary
);
router.get("/for-bug", authMiddleware, access, validate(guidesForBugSchema), TestGuideController.guidesForBug);
router.post("/", authMiddleware, access, validate(createTestGuideSchema), TestGuideController.create);
router.post("/bulk-delete", authMiddleware, access, validate(bulkDeleteGuidesSchema), TestGuideController.removeMany);
router.post("/bulk-status", authMiddleware, access, validate(bulkGuideStatusSchema), TestGuideController.setStatusMany);
router.get("/:id", authMiddleware, access, validate(idParamSchema), TestGuideController.fetchById);
router.patch("/:id", authMiddleware, access, validate(updateTestGuideSchema), TestGuideController.update);
router.delete("/:id", authMiddleware, access, validate(idParamSchema), TestGuideController.remove);
router.patch("/:id/status", authMiddleware, access, validate(setTestGuideStatusSchema), TestGuideController.setStatus);
router.put("/:id/assignees", authMiddleware, access, validate(assignGuideSchema), TestGuideController.assign);
router.get("/:id/progress", authMiddleware, access, validate(fetchProgressSchema), TestGuideController.progress);
router.put("/:id/drift", authMiddleware, access, validate(reportDriftSchema), TestGuideController.reportDrift);
router.post(
  "/:id/regression-checks",
  authMiddleware,
  access,
  validate(addRegressionCheckSchema),
  TestGuideController.addRegressionCheck
);
router.put("/:id/checks/:checkId", authMiddleware, access, validate(setCheckSchema), TestGuideController.setCheck);
router.put(
  "/:id/checks/:checkId/links",
  authMiddleware,
  access,
  validate(linkCheckSchema),
  TestGuideController.linkCheck
);

module.exports = router;
