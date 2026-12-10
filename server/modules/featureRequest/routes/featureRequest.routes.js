// modules/featureRequest/routes/featureRequest.routes.js
const router = require("express").Router();
const { validate } = require("../../../shared/middleware/validate.middleware");
const { authMiddleware } = require("../../../shared/middleware/auth.middleware");
const { requireProjectAccess } = require("../../../shared/access/can");
const {
  createFeatureRequestSchema,
  updateStatusSchema,
  bulkAssignFeatureRequestsSchema,
  bulkDeleteFeatureRequestsSchema,
  moveFeatureRequestSchema,
  idParamSchema,
  codeParamSchema,
  fetchFeatureRequestsSchema,
  commentSchema,
  editCommentSchema,
  reactionSchema,
  fetchCommentsSchema,
  commentIdParamSchema,
} = require("../validators/featureRequest.schema");
const { FeatureRequestController } = require("../controllers/featureRequest.controller");
const { reviewAnswerSchema } = require("../../reviewPrompt/validators/reviewPrompt.schema");

router.get(
  "/",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(fetchFeatureRequestsSchema),
  FeatureRequestController.fetchAll
);
router.get(
  "/by-code/:code",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(codeParamSchema),
  FeatureRequestController.fetchByCode
);
router.get("/:id", authMiddleware, requireProjectAccess("Defects and feature requests — decided by role in the project"), validate(idParamSchema), FeatureRequestController.fetchById);
router.post(
  "/",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(createFeatureRequestSchema),
  FeatureRequestController.create
);
router.post(
  "/bulk-assign",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(bulkAssignFeatureRequestsSchema),
  FeatureRequestController.bulkAssign
);
router.post(
  "/bulk-delete",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(bulkDeleteFeatureRequestsSchema),
  FeatureRequestController.bulkDelete
);
router.patch(
  "/:id",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(updateStatusSchema),
  FeatureRequestController.updateStatus
);
// Switching a request to another project (it was submitted to the wrong one) —
// needs to manage both projects; the service decides.
router.post(
  "/:id/move",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(moveFeatureRequestSchema),
  FeatureRequestController.move
);
// The assignee marking their work done from the reminder — assignee-only, in the service.
router.post(
  "/:id/submit-for-review",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(idParamSchema),
  FeatureRequestController.submitForReview
);
// The submitter's answer to a review reminder — submitter-only, in the service.
router.post(
  "/:id/review",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(reviewAnswerSchema),
  FeatureRequestController.answerReview
);
router.delete(
  "/:id",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(idParamSchema),
  FeatureRequestController.remove
);
router.get(
  "/:id/history",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(idParamSchema),
  FeatureRequestController.history
);
router.post("/:id/vote", authMiddleware, requireProjectAccess("Defects and feature requests — decided by role in the project"), validate(idParamSchema), FeatureRequestController.vote);

router.get(
  "/:id/comments",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(fetchCommentsSchema),
  FeatureRequestController.fetchComments
);
router.post(
  "/:id/comments",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(commentSchema),
  FeatureRequestController.addComment
);
router.delete(
  "/:id/comments/:commentId",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(commentIdParamSchema),
  FeatureRequestController.removeComment
);
router.patch(
  "/:id/comments/:commentId",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(editCommentSchema),
  FeatureRequestController.editComment
);
router.post(
  "/:id/comments/:commentId/reactions",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(reactionSchema),
  FeatureRequestController.setCommentReaction
);

module.exports = router;
