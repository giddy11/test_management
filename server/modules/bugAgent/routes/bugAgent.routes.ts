// modules/bugAgent/routes/bugAgent.routes.ts — /api/v1/bug-agent
// The VS Code extension's bug runner: agent steps, and the results it records
// on bugs (read back by the web app's bug pages).
// project.read at the route; the caller's role in the bug's project decides
// the rest (see BugAgentService).
import { BugAgentController } from "../controllers/bugAgent.controller";
import {
  bugAgentStepRequestSchema,
  bugChecksHistorySchema,
  bugTestCaseSchema,
  latestBugChecksSchema,
  recordBugCheckSchema,
  saveBugTestCaseSchema,
} from "../validators/bugAgent.schema";

const router = require("express").Router();
const { validate } = require("../../../shared/middleware/validate.middleware");
const { authMiddleware } = require("../../../shared/middleware/auth.middleware");
const { requireProjectAccess, requirePermission } = require("../../../shared/access/can");
const { buildLimiter } = require("../../../shared/middleware/rateLimiter.middleware");

const access = requireProjectAccess("Bug checks — decided by role in the bug's project");

// One run takes many steps, and "run all" runs one per bug, so the agent has
// its own allowance rather than the shared AI limiter.
const stepLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  max: 300,
  message: "The bug runner has made a lot of requests. Please wait a few minutes and try again.",
  keyGenerator: (req: any) => (req.user?.id ? `bug-agent:${req.user.id}` : `bug-agent-ip:${req.ip}`),
});

router.post(
  "/step",
  authMiddleware,
  requirePermission("ai.use"),
  stepLimiter,
  validate(bugAgentStepRequestSchema),
  BugAgentController.step
);
router.get("/checks", authMiddleware, access, validate(latestBugChecksSchema), BugAgentController.latest);
router.get("/bugs/:bugId/checks", authMiddleware, access, validate(bugChecksHistorySchema), BugAgentController.history);
router.post("/bugs/:bugId/checks", authMiddleware, access, validate(recordBugCheckSchema), BugAgentController.record);
// The bug's check as a test case in one of the project's suites (project leads).
router.get("/bugs/:bugId/test-case", authMiddleware, access, validate(bugTestCaseSchema), BugAgentController.testCase);
router.post("/bugs/:bugId/test-case", authMiddleware, access, validate(saveBugTestCaseSchema), BugAgentController.saveTestCase);

module.exports = router;
