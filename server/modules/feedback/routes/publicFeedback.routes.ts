// modules/feedback/routes/publicFeedback.routes.ts
// Unauthenticated endpoints for the embeddable public feedback form.
// The project's feedback_token (a UUID) is the only credential.
import { FeedbackController } from "../controllers/feedback.controller";
import { FeedbackCommentController } from "../controllers/feedbackComment.controller";
import {
  publicFormParamSchema,
  submitFeedbackSchema,
  publicCompanyTicketsSchema,
  requestMyTicketsCodeSchema,
  listMyTicketsSchema,
  publicFetchCommentsSchema,
  publicAddCommentSchema,
  publicEmailTranscriptSchema,
  submitRatingSchema,
  siteProductSchema,
  extensionMyTicketsSchema,
  customerDraftSchema,
} from "../validators/feedback.schema";

const router = require("express").Router();
const { publicRoute } = require("../../../shared/access/can");
const rateLimit = require("express-rate-limit");
const { validate } = require("../../../shared/middleware/validate.middleware");
const { uploadMany, uploadTicketFiles } = require("../../../shared/middleware/upload.middleware");
const { authRateLimiter } = require("../../../shared/middleware/rateLimiter.middleware");

// Stricter than the app-wide limiter — this endpoint is on the open internet.
const submitLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many submissions — please try again later", statusCode: 429 },
});

// A comment thread is a back-and-forth, not a one-shot submission — looser
// than submitLimiter so a real conversation doesn't get throttled, but still
// well below anything a script could use to brute-force the OTP code (that's
// separately rate-limited via authRateLimiter on /my-tickets/code).
const commentLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many requests — please try again shortly", statusCode: 429 },
});

// A transcript is one email per request, to the ticket's own (verified)
// address — a handful an hour is plenty for a person, and keeps it useless
// as a way to flood someone's inbox.
const transcriptLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many transcript requests — please try again later", statusCode: 429 },
});

// A partner's own dashboard, refreshing/paging more often than a one-shot
// submission would — looser than submitLimiter, same ceiling as commentLimiter.
const listTicketsLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many requests — please try again shortly", statusCode: 429 },
});

// A submitter's own ticket history, no account — email a code (same rate
// limit as the auth module's own OTP flows), then trade it for the list;
// reusable until it expires, not single-use, so refreshing the page doesn't
// need a new one. Registered before the "/:token" routes below — otherwise
// "/my-tickets" would match that single-segment param route first.
router.post(
  "/my-tickets/code", publicRoute("Submitter ticket history — email + one-time code"),
  authRateLimiter,
  validate(requestMyTicketsCodeSchema),
  FeedbackController.requestMyTicketsCode
);
router.post(
  "/my-tickets", publicRoute("Submitter ticket history — email + one-time code"),
  authRateLimiter,
  validate(listMyTicketsSchema),
  FeedbackController.listMyTickets
);

// The browser extension's customer report (no account): which product the
// customer's site is, so their report goes there. Only the host is sent.
router.get(
  "/extension/site", publicRoute("Browser extension customer report — which product a site is"),
  listTicketsLimiter,
  validate(siteProductSchema),
  FeedbackController.siteProduct
);
router.post(
  "/extension/my-tickets", publicRoute("Browser extension customer tickets — HMAC receipt"),
  listTicketsLimiter,
  validate(extensionMyTicketsSchema),
  FeedbackController.listExtensionTickets
);

// The AI's write-up of a customer's report, on the organisation's AI key, so
// tighter than a submission: a person drafts a few times, a script can't run up
// the bill.
const draftLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many AI drafts — please try again later, or write it yourself", statusCode: 429 },
});
router.post(
  "/:token/draft", publicRoute("Token-gated public form"),
  draftLimiter,
  validate(customerDraftSchema),
  FeedbackController.customerDraft
);

router.get("/:token", publicRoute("Token-gated public form"), validate(publicFormParamSchema), FeedbackController.publicForm);
// Multipart: up to 5 optional screenshots. File middleware must run before
// validate() so the non-file fields exist on req.body.
router.post(
  "/:token", publicRoute("Token-gated public form"),
  submitLimiter,
  uploadMany("images", 5),
  validate(submitFeedbackSchema),
  FeedbackController.publicSubmit
);

// Everything raised against this token's form — a partner's own dashboard,
// not a single submitter's history (that's /my-tickets above).
router.get(
  "/:token/tickets", publicRoute("Token-gated public form"),
  listTicketsLimiter,
  validate(publicCompanyTicketsSchema),
  FeedbackController.publicListTickets
);

// Ticket comment thread — the submitter proves ownership the same way
// "My Tickets" does (email + the emailed OTP code, sent in the body so it
// never lands in a URL/query string or a server log).
router.post(
  "/:id/comments/view", publicRoute("Token-gated ticket thread"),
  commentLimiter,
  validate(publicFetchCommentsSchema),
  FeedbackCommentController.publicList
);
router.post(
  "/:id/comments", publicRoute("Token-gated ticket thread"),
  commentLimiter,
  uploadTicketFiles("attachments", 5, 25),
  validate(publicAddCommentSchema),
  FeedbackCommentController.publicCreate
);
// Emails the whole thread to the ticket's own address — tighter than the
// thread's own limit, since every call sends an email.
router.post(
  "/:id/transcript", publicRoute("Token-gated ticket thread"),
  transcriptLimiter,
  validate(publicEmailTranscriptSchema),
  FeedbackCommentController.publicEmailTranscript
);

// A resolved ticket's one-time satisfaction rating, from the "My Tickets"
// page — same email/code proof of ownership as /my-tickets above.
router.post(
  "/:id/rating", publicRoute("Token-gated satisfaction rating"),
  commentLimiter,
  validate(submitRatingSchema),
  FeedbackController.submitRating
);

module.exports = router;
