// modules/testGuide/routes/testGuide.routes.ts — /api/v1/test-guides
// Testing guides: step-by-step walkthroughs for testers, generated from the
// codebase by the TestMate VS Code extension or written by hand.
// project.read at the route; the caller's role in the project decides the rest
// (see TestGuideService).
import { TestGuideController } from "../controllers/testGuide.controller";
import {
  createTestGuideSchema,
  fetchProgressSchema,
  fetchTestGuidesSchema,
  idParamSchema,
  setCheckSchema,
  setTestGuideStatusSchema,
  updateTestGuideSchema,
} from "../validators/testGuide.schema";

const router = require("express").Router();
const { validate } = require("../../../shared/middleware/validate.middleware");
const { authMiddleware } = require("../../../shared/middleware/auth.middleware");
const { requireProjectAccess } = require("../../../shared/access/can");

const access = requireProjectAccess("Testing guides — decided by role in the project");

router.get("/", authMiddleware, access, validate(fetchTestGuidesSchema), TestGuideController.fetchAll);
router.post("/", authMiddleware, access, validate(createTestGuideSchema), TestGuideController.create);
router.get("/:id", authMiddleware, access, validate(idParamSchema), TestGuideController.fetchById);
router.patch("/:id", authMiddleware, access, validate(updateTestGuideSchema), TestGuideController.update);
router.delete("/:id", authMiddleware, access, validate(idParamSchema), TestGuideController.remove);
router.patch("/:id/status", authMiddleware, access, validate(setTestGuideStatusSchema), TestGuideController.setStatus);
router.get("/:id/progress", authMiddleware, access, validate(fetchProgressSchema), TestGuideController.progress);
router.put("/:id/checks/:checkId", authMiddleware, access, validate(setCheckSchema), TestGuideController.setCheck);

module.exports = router;
