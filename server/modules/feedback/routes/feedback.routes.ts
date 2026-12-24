// modules/feedback/routes/feedback.routes.ts — authenticated feedback triage.
import { FeedbackController } from "../controllers/feedback.controller";
import { FeedbackCommentController } from "../controllers/feedbackComment.controller";
import {
  fetchFeedbackSchema,
  manageFeedbackSchema,
  moveFeedbackSchema,
  bulkAssignFeedbackSchema,
  bulkDeleteFeedbackSchema,
  feedbackIdParamSchema,
  feedbackLinkSchema,
  fetchFeedbackCommentsSchema,
  commentAttachmentFileSchema,
  ticketAttachmentFileSchema,
  addFeedbackCommentSchema,
  serviceDesk4uSupportTicketSchema,
} from "../validators/feedback.schema";

const router = require("express").Router();
const { validate } = require("../../../shared/middleware/validate.middleware");
const { authMiddleware } = require("../../../shared/middleware/auth.middleware");
const { requireProjectAccess, requireAuthenticatedOnly } = require("../../../shared/access/can");
const { uploadTicketFiles, uploadCommentAttachments } = require("../../../shared/middleware/upload.middleware");

// projectId omitted => cross-project view (role-scoped in the service).
router.get(
  "/",
  authMiddleware,
  requireProjectAccess("Customer tickets — decided by role in the project"),
  validate(fetchFeedbackSchema),
  FeedbackController.fetchAll
);

// Status/assignment changes: admins + the project's team leads (service-enforced).
router.post(
  "/bulk-assign",
  authMiddleware,
  requireProjectAccess("Customer tickets — decided by role in the project"),
  validate(bulkAssignFeedbackSchema),
  FeedbackController.bulkAssign
);

router.post(
  "/bulk-delete",
  authMiddleware,
  requireProjectAccess("Customer tickets — decided by role in the project"),
  validate(bulkDeleteFeedbackSchema),
  FeedbackController.bulkDelete
);

router.patch(
  "/:id",
  authMiddleware,
  requireProjectAccess("Customer tickets — decided by role in the project"),
  validate(manageFeedbackSchema),
  FeedbackController.manage
);

// Switching a ticket to another project (it was raised against the wrong one) —
// admins + team leads of both projects (service-enforced).
router.post(
  "/:id/move",
  authMiddleware,
  requireProjectAccess("Customer tickets — decided by role in the project"),
  validate(moveFeedbackSchema),
  FeedbackController.move
);

router.get(
  "/:id/history",
  authMiddleware,
  requireProjectAccess("Customer tickets — decided by role in the project"),
  validate(feedbackIdParamSchema),
  FeedbackController.history
);

// Deleting is a management decision — admins + the project's team lead only
// (service-enforced, same bar as reassignment).
router.delete(
  "/:id",
  authMiddleware,
  requireProjectAccess("Customer tickets — decided by role in the project"),
  validate(feedbackIdParamSchema),
  FeedbackController.remove
);

// Ticket comment thread — same access bar as managing the ticket: admins,
// the project's team lead, or an assignee can post; any project member who
// can already see the ticket can read the thread.
router.get(
  "/:id/comments",
  authMiddleware,
  requireProjectAccess("Customer tickets — decided by role in the project"),
  validate(fetchFeedbackCommentsSchema),
  FeedbackCommentController.list
);
// One file in a message, read by the server (public links to zips and PDFs can
// be blocked by the storage account). Same access as the thread.
router.get(
  "/:id/comments/:commentId/attachments/:index/file",
  authMiddleware,
  requireProjectAccess("Customer tickets — decided by role in the project"),
  validate(commentAttachmentFileSchema),
  FeedbackCommentController.downloadAttachment
);
router.post(
  "/:id/comments",
  authMiddleware,
  requireProjectAccess("Customer tickets — decided by role in the project"),
  uploadTicketFiles("attachments", 5, 25),
  validate(addFeedbackCommentSchema),
  FeedbackCommentController.create
);

// One of the files the ticket was raised with (a message's files have their own
// route above), read by the server for the same reason.
router.get(
  "/:id/attachments/:attachmentId/file",
  authMiddleware,
  requireProjectAccess("Customer tickets — decided by role in the project"),
  validate(ticketAttachmentFileSchema),
  FeedbackController.downloadAttachment
);

// ServiceDesk4u's own in-app WhatsApp widget — any signed-in user (including
// external IT supporters) can contact ServiceDesk4u support, so no permission
// beyond being authenticated. Files are optional; without any it's plain JSON.
router.post(
  "/testmate-support",
  authMiddleware,
  requireAuthenticatedOnly("Contact ServiceDesk4u support — own ticket, details from own account"),
  uploadCommentAttachments("attachments", 5, 10),
  validate(serviceDesk4uSupportTicketSchema),
  FeedbackController.serviceDesk4uSupport
);

// Enabling/rotating/disabling a project's public form link — admins only.
router.post(
  "/projects/:id/link",
  authMiddleware,
  requireProjectAccess("Customer tickets — decided by role in the project"),
  validate(feedbackLinkSchema),
  FeedbackController.setLink
);

module.exports = router;
