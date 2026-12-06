// modules/bug/routes/bugAttachment.routes.js
const router = require("express").Router();
const { validate } = require("../../../shared/middleware/validate.middleware");
const { authMiddleware } = require("../../../shared/middleware/auth.middleware");
const { requireProjectAccess } = require("../../../shared/access/can");
// uploadTicketFiles: images, documents and screen-recording videos.
const { uploadTicketFiles } = require("../../../shared/middleware/upload.middleware");
const {
  bugIdParamSchema,
  attachmentParamsSchema,
} = require("../validators/bugAttachment.schema");
const { BugAttachmentController } = require("../controllers/bugAttachment.controller");

// GET    /bugs/:id/attachments
router.get(
  "/:id/attachments",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(bugIdParamSchema),
  BugAttachmentController.list
);

// GET    /bugs/:id/attachments/:attachmentId/file — the bytes, read by the server
// (public links to zips and PDFs can be blocked by the storage account)
router.get(
  "/:id/attachments/:attachmentId/file",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(attachmentParamsSchema),
  BugAttachmentController.download
);

// POST   /bugs/:id/attachments  (multipart/form-data, field "images", up to 10:
// screenshots, documents, text/log files, zip archives or a screen recording;
// 25 MB each: the browser extension's recording is capped at 24 MB)
router.post(
  "/:id/attachments",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  uploadTicketFiles("images", 10, 25), // ① parse + validate files
  validate(bugIdParamSchema), // ② validate params
  BugAttachmentController.upload
);

// DELETE /bugs/:id/attachments/:attachmentId
router.delete(
  "/:id/attachments/:attachmentId",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(attachmentParamsSchema),
  BugAttachmentController.remove
);

module.exports = router;
