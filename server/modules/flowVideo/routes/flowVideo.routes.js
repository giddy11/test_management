// modules/flowVideo/routes/flowVideo.routes.js — /api/v1/flow-videos
// Screen recordings of a flow, shared to a project from the browser extension
// and shown on the project's "Flow videos" tab. project.read at the route; the
// caller's role in the project decides the rest (see FlowVideoService).
const router = require("express").Router();
const { validate } = require("../../../shared/middleware/validate.middleware");
const { authMiddleware } = require("../../../shared/middleware/auth.middleware");
const { requireProjectAccess } = require("../../../shared/access/can");
const { uploadVideo } = require("../../../shared/middleware/upload.middleware");
const {
  listSchema,
  createSchema,
  updateSchema,
  moveSchema,
  bulkDeleteSchema,
  idParamSchema,
  addLinkSchema,
  removeLinkSchema,
  linkedSchema,
} = require("../validators/flowVideo.schema");
const { FlowVideoController } = require("../controllers/flowVideo.controller");

const access = requireProjectAccess("Flow videos — decided by role in the project");

// The largest video taken, in MB. Cloudinary's free plan stops at 100.
const MAX_VIDEO_MB = 100;

router.get("/", authMiddleware, access, validate(listSchema), FlowVideoController.list);
// The videos linked to one bug, feature request or ticket (shown on its page).
router.get("/linked", authMiddleware, access, validate(linkedSchema), FlowVideoController.linked);

// multipart/form-data: field "video" plus projectId, title, description, pageUrl, durationSeconds
router.post(
  "/",
  authMiddleware,
  access,
  uploadVideo("video", MAX_VIDEO_MB), // ① parse + validate the file
  validate(createSchema), // ② validate the fields next to it
  FlowVideoController.create
);

// Several videos of one project at once (ticked in the gallery). Before the "/:id" routes.
router.post("/bulk-delete", authMiddleware, access, validate(bulkDeleteSchema), FlowVideoController.removeMany);

router.patch("/:id", authMiddleware, access, validate(updateSchema), FlowVideoController.update);
// Switching a video to another project (it was shared to the wrong one) — needs to
// manage both projects; the service decides.
router.post("/:id/move", authMiddleware, access, validate(moveSchema), FlowVideoController.move);
// Linking a video to a bug, feature request or ticket of its project, and taking
// the link off again; the service decides who may.
router.post("/:id/links", authMiddleware, access, validate(addLinkSchema), FlowVideoController.addLink);
router.delete("/:id/links/:linkId", authMiddleware, access, validate(removeLinkSchema), FlowVideoController.removeLink);
router.delete("/:id", authMiddleware, access, validate(idParamSchema), FlowVideoController.remove);

module.exports = router;
