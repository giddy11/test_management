// modules/bug/routes/bug.routes.js
const router = require("express").Router();
const { validate } = require("../../../shared/middleware/validate.middleware");
const { authMiddleware } = require("../../../shared/middleware/auth.middleware");
const { requireProjectAccess } = require("../../../shared/access/can");
const {
  createBugSchema,
  manageBugSchema,
  bulkAssignBugsSchema,
  bulkDeleteBugsSchema,
  moveBugSchema,
  idParamSchema,
  codeParamSchema,
  fetchBugsSchema,
  commentSchema,
  editCommentSchema,
  reactionSchema,
  fetchCommentsSchema,
  commentIdParamSchema,
} = require("../validators/bug.schema");
const { BugController } = require("../controllers/bug.controller");
const { reviewAnswerSchema } = require("../../reviewPrompt/validators/reviewPrompt.schema");

router.get("/", authMiddleware, requireProjectAccess("Defects and feature requests — decided by role in the project"), validate(fetchBugsSchema), BugController.fetchAll);
router.get(
  "/by-code/:code",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(codeParamSchema),
  BugController.fetchByCode
);
router.get("/:id", authMiddleware, requireProjectAccess("Defects and feature requests — decided by role in the project"), validate(idParamSchema), BugController.fetchById);
router.get(
  "/:id/history",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(idParamSchema),
  BugController.history
);
router.post("/", authMiddleware, requireProjectAccess("Defects and feature requests — decided by role in the project"), validate(createBugSchema), BugController.create);
router.post(
  "/bulk-assign",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(bulkAssignBugsSchema),
  BugController.bulkAssign
);
router.post(
  "/bulk-delete",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(bulkDeleteBugsSchema),
  BugController.bulkDelete
);
router.patch(
  "/:id",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(manageBugSchema),
  BugController.manage
);
// Switching a bug to another project (it was reported in the wrong one) — needs
// to manage both projects; the service decides.
router.post(
  "/:id/move",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(moveBugSchema),
  BugController.move
);
// The assignee marking their work done from the reminder — assignee-only, in the service.
router.post(
  "/:id/submit-for-review",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(idParamSchema),
  BugController.submitForReview
);
// The reporter's answer to a review reminder — reporter-only, in the service.
router.post(
  "/:id/review",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(reviewAnswerSchema),
  BugController.answerReview
);
router.delete(
  "/:id",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(idParamSchema),
  BugController.remove
);

router.get(
  "/:id/comments",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(fetchCommentsSchema),
  BugController.fetchComments
);
router.post(
  "/:id/comments",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(commentSchema),
  BugController.addComment
);
router.delete(
  "/:id/comments/:commentId",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(commentIdParamSchema),
  BugController.removeComment
);
router.patch(
  "/:id/comments/:commentId",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(editCommentSchema),
  BugController.editComment
);
router.post(
  "/:id/comments/:commentId/reactions",
  authMiddleware,
  requireProjectAccess("Defects and feature requests — decided by role in the project"),
  validate(reactionSchema),
  BugController.setCommentReaction
);

module.exports = router;
