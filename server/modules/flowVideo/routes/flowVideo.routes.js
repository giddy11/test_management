// modules/flowVideo/routes/flowVideo.routes.js — /api/v1/flow-videos
// Screen recordings of a flow, shared to a project from the browser extension
// and shown on the project's "Flow videos" tab. project.read at the route; the
// caller's role in the project decides the rest (see FlowVideoService).
const router = require("express").Router();
const rateLimit = require("express-rate-limit");
const { validate } = require("../../../shared/middleware/validate.middleware");
const { authMiddleware } = require("../../../shared/middleware/auth.middleware");
const { requireProjectAccess, requirePermission } = require("../../../shared/access/can");
const { aiRateLimiter } = require("../../../shared/middleware/rateLimiter.middleware");
const { uploadVideo, uploadMany } = require("../../../shared/middleware/upload.middleware");
const {
  addShotsSchema,
  shotParamSchema,
  updateShotSchema,
  listSchema,
  createSchema,
  updateSchema,
  moveSchema,
  bulkDeleteSchema,
  idParamSchema,
  addLinkSchema,
  removeLinkSchema,
  linkedSchema,
  shareParamSchema,
  setLinkAccessSchema,
  inviteSchema,
  inviteParamSchema,
  updateUserFlowSchema,
  cleanTranscriptSchema,
  createNarrationSchema,
  narrationParamSchema,
} = require("../validators/flowVideo.schema");
const { FlowVideoController } = require("../controllers/flowVideo.controller");
const { FlowVideoShareController } = require("../controllers/flowVideoShare.controller");

const access = requireProjectAccess("Flow videos — decided by role in the project");

// Every invite is an email to a stranger's address, so a person gets a modest
// number an hour: plenty to share a few videos, not enough to use this as a mailer.
const inviteLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 60,
  keyGenerator: (req) => (req.user?.id ? `flow-video-share:${req.user.id}` : `flow-video-share-ip:${req.ip}`),
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "You've sent a lot of invitations — please try again later", statusCode: 429 },
});

// The largest video taken, in MB. Cloudinary's free plan stops at 100.
const MAX_VIDEO_MB = 100;
// A click screenshot is a JPEG of about 100-300 KB; a few at a time.
const MAX_SHOT_MB = 2;
const MAX_SHOTS_PER_REQUEST = 8;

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

// "Clean up with AI" on a transcript (not saved yet, or being edited): tidied text comes back
// and nothing is stored. Needs ai.use and counts against the AI rate limit; the service checks
// the person can open the project.
router.post("/clean-transcript", authMiddleware, requirePermission("ai.use"), aiRateLimiter, validate(cleanTranscriptSchema), FlowVideoController.cleanTranscript);

// The AI voices a video can be narrated in.
router.get("/narration-voices", authMiddleware, access, FlowVideoController.narrationVoices);

// Several videos of one project at once (ticked in the gallery). Before the "/:id" routes.
router.post("/bulk-delete", authMiddleware, access, validate(bulkDeleteSchema), FlowVideoController.removeMany);

router.patch("/:id", authMiddleware, access, validate(updateSchema), FlowVideoController.update);
// What the video says, if it has a transcript. Anyone who can open the project reads it.
router.get("/:id/transcript", authMiddleware, access, validate(idParamSchema), FlowVideoController.transcript);
// The user flow the AI writes from the transcript: anyone on the project reads it;
// writing and clearing it is the sharer's or the team lead's (the service decides),
// and writing needs ai.use and counts against the AI rate limit.
router.get("/:id/user-flow", authMiddleware, access, validate(idParamSchema), FlowVideoController.userFlow);
router.post("/:id/user-flow", authMiddleware, requirePermission("ai.use"), aiRateLimiter, validate(idParamSchema), FlowVideoController.generateUserFlow);
router.put("/:id/user-flow", authMiddleware, access, validate(updateUserFlowSchema), FlowVideoController.updateUserFlow);
router.delete("/:id/user-flow", authMiddleware, access, validate(idParamSchema), FlowVideoController.removeUserFlow);
// The flow as a draft testing guide. Not the sharer's call alone: it adds a guide to the
// project, so the service asks the guides' own question (can they add to the project?).
router.post("/:id/testing-guide", authMiddleware, access, validate(idParamSchema), FlowVideoController.createGuideFromUserFlow);
// AI narration: the transcript read aloud in one of the AI's voices, as an audio track the video can
// play with. Anyone on the project reads the list; recording and deleting one is the sharer's or the
// team lead's (the service decides), and recording needs ai.use and counts against the AI rate limit.
router.get("/:id/narrations", authMiddleware, access, validate(idParamSchema), FlowVideoController.narrations);
router.post("/:id/narrations", authMiddleware, requirePermission("ai.use"), aiRateLimiter, validate(createNarrationSchema), FlowVideoController.createNarration);
router.delete("/:id/narrations/:narrationId", authMiddleware, access, validate(narrationParamSchema), FlowVideoController.removeNarration);
// The screenshots taken at each click while it was recorded (the browser extension
// sends them after the video, a few at a time). Anyone on the project reads them;
// adding, rewording and deleting is the sharer's or the team lead's (the service decides).
router.get("/:id/shots", authMiddleware, access, validate(idParamSchema), FlowVideoController.shots);
router.post(
  "/:id/shots",
  authMiddleware,
  access,
  uploadMany("shots", MAX_SHOTS_PER_REQUEST, MAX_SHOT_MB), // ① parse + validate the pictures
  validate(addShotsSchema), // ② validate what each shows
  FlowVideoController.addShots
);
router.patch("/:id/shots/:shotId", authMiddleware, access, validate(updateShotSchema), FlowVideoController.updateShot);
router.delete("/:id/shots/:shotId", authMiddleware, access, validate(shotParamSchema), FlowVideoController.removeShot);
// Switching a video to another project (it was shared to the wrong one) — needs to
// manage both projects; the service decides.
router.post("/:id/move", authMiddleware, access, validate(moveSchema), FlowVideoController.move);
// Linking a video to a bug, feature request or ticket of its project, and taking
// the link off again; the service decides who may.
router.post("/:id/links", authMiddleware, access, validate(addLinkSchema), FlowVideoController.addLink);
router.delete("/:id/links/:linkId", authMiddleware, access, validate(removeLinkSchema), FlowVideoController.removeLink);

// Sharing with people outside the organisation, who watch with no account (their
// side is /public/flow-videos). The sharer or the team lead; the service decides.
router.get("/:id/sharing", authMiddleware, access, validate(shareParamSchema), FlowVideoShareController.get);
router.put("/:id/sharing/link", authMiddleware, access, validate(setLinkAccessSchema), FlowVideoShareController.setLinkAccess);
router.post("/:id/sharing/invites", authMiddleware, access, inviteLimiter, validate(inviteSchema), FlowVideoShareController.invite);
router.post(
  "/:id/sharing/invites/:inviteId/resend",
  authMiddleware,
  access,
  inviteLimiter,
  validate(inviteParamSchema),
  FlowVideoShareController.resend
);
router.delete("/:id/sharing/invites/:inviteId", authMiddleware, access, validate(inviteParamSchema), FlowVideoShareController.removeInvite);

router.delete("/:id", authMiddleware, access, validate(idParamSchema), FlowVideoController.remove);

module.exports = router;
