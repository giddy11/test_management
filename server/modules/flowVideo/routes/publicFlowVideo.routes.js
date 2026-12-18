// modules/flowVideo/routes/publicFlowVideo.routes.js — /api/v1/public/flow-videos
// Unauthenticated: what a flow video's share link opens, for people with no account.
// The token in the address (an invite's own, or the video's "anyone with the link"
// one) is the only credential; see FlowVideoShareService.
const router = require("express").Router();
const rateLimit = require("express-rate-limit");
const { publicRoute } = require("../../../shared/access/can");
const { validate } = require("../../../shared/middleware/validate.middleware");
const { watchSchema } = require("../validators/flowVideo.schema");
const { FlowVideoShareController } = require("../controllers/flowVideoShare.controller");

// A person opens a link a few times; a script guessing tokens (192 random bits, so
// it can't succeed) or hammering the page gets nowhere.
const watchLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many requests — please try again shortly", statusCode: 429 },
});

router.get("/:token", publicRoute("Token-gated shared flow video"), watchLimiter, validate(watchSchema), FlowVideoShareController.watch);

module.exports = router;
