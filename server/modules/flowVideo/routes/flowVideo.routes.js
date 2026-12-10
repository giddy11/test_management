// modules/flowVideo/routes/flowVideo.routes.js — /api/v1/flow-videos
// Screen recordings of a flow, shared to a project from the browser extension
// and shown on the project's "Flow videos" tab. project.read at the route; the
// caller's role in the project decides the rest (see FlowVideoService).
const router = require("express").Router();
const { validate } = require("../../../shared/middleware/validate.middleware");
const { authMiddleware } = require("../../../shared/middleware/auth.middleware");
const { requireProjectAccess } = require("../../../shared/access/can");
const { uploadVideo } = require("../../../shared/middleware/upload.middleware");
const { listSchema, createSchema, updateSchema, moveSchema, idParamSchema } = require("../validators/flowVideo.schema");
const { FlowVideoController } = require("../controllers/flowVideo.controller");

const access = requireProjectAccess("Flow videos — decided by role in the project");

// The largest video taken, in MB. Cloudinary's free plan stops at 100.
const MAX_VIDEO_MB = 100;

router.get("/", authMiddleware, access, validate(listSchema), FlowVideoController.list);

// multipart/form-data: field "video" plus projectId, title, description, pageUrl, durationSeconds
router.post(
  "/",
  authMiddleware,
  access,
  uploadVideo("video", MAX_VIDEO_MB), // ① parse + validate the file
  validate(createSchema), // ② validate the fields next to it
  FlowVideoController.create
);

router.patch("/:id", authMiddleware, access, validate(updateSchema), FlowVideoController.update);
// Switching a video to another project (it was shared to the wrong one) — needs to
// manage both projects; the service decides.
router.post("/:id/move", authMiddleware, access, validate(moveSchema), FlowVideoController.move);
router.delete("/:id", authMiddleware, access, validate(idParamSchema), FlowVideoController.remove);

module.exports = router;
