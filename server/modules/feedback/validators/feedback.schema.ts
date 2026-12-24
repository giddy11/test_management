// modules/feedback/validators/feedback.schema.ts
import { z } from "zod";
import { CUSTOMER_REPORT_TYPES } from "../../ai/domain/customerReportDraft";
import { draftImages } from "../../ai/validators/ai.schema";

const { enums } = require("../../../config/constants");

// constants.js exposes plain string arrays; zod's enum wants a tuple type.
const feedbackTypes = enums.feedbackType as [string, ...string[]];
const feedbackStatuses = enums.feedbackStatus as [string, ...string[]];

export const publicFormParamSchema = z.object({
  params: z.object({ token: z.string().uuid() }),
});

export const submitFeedbackSchema = z.object({
  params: z.object({ token: z.string().uuid() }),
  body: z.object({
    type: z.enum(feedbackTypes),
    title: z.string().min(1).max(200),
    description: z.string().min(1).max(5000),
    suiteName: z.string().max(200).optional(),
    submitterName: z.string().min(1).max(120),
    submitterEmail: z.string().email().max(255),
    // E.164 (e.g. "+2348012345678") — produced by the international phone input.
    submitterPhone: z.string().regex(/^\+[1-9]\d{6,14}$/, "Invalid phone number").optional(),
    // Sent by the browser extension's customer report (FeedbackChannel.EXTENSION).
    source: z.literal("extension").optional(),
  }),
});

// ServiceDesk4u's own in-app WhatsApp widget logs a ticket just before handing
// the user off to wa.me. Name, email and company come from their account
// server-side, so only the message and its context are posted.
export const serviceDesk4uSupportTicketSchema = z.object({
  body: z.object({
    type: z.enum(feedbackTypes),
    message: z.string().trim().min(1).max(4000),
    submitterPhone: z.string().regex(/^\+[1-9]\d{6,14}$/, "Invalid phone number").optional(),
    pageUrl: z.string().trim().max(500).optional(),
  }),
});

// A partner's own dashboard listing everything raised against its project's
// (or client company's) form — same token as submitFeedbackSchema, paginated.
export const publicCompanyTicketsSchema = z.object({
  params: z.object({ token: z.string().uuid() }),
  query: z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    type: z.enum(feedbackTypes).optional(),
  }),
});

// ── Submitter's own ticket history (public, no account) ─────────────────────

export const requestMyTicketsCodeSchema = z.object({
  body: z.object({ email: z.string().email().max(255) }),
});

export const listMyTicketsSchema = z.object({
  body: z.object({
    email: z.string().email().max(255),
    code: z.string().length(6),
  }),
});

export const fetchFeedbackSchema = z.object({
  query: z.object({
    // Optional — omitted means the cross-project view (scoped by role in the service).
    projectId: z.string().uuid().optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    status: z.enum(feedbackStatuses).optional(),
    type: z.enum(feedbackTypes).optional(),
    search: z.string().optional(),
    // Narrows to tickets not yet Closed — the tab-count "pending" figure.
    pending: z.coerce.boolean().optional(),
  }),
});

// ── IT support portal (it_support role) ─────────────────────────────────────
const supportStatuses = enums.supportStatus as [string, ...string[]];
const feedbackSeverities = enums.feedbackSeverity as [string, ...string[]];

export const supportQueueSchema = z.object({
  query: z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    supportStatus: z.enum(supportStatuses).optional(),
    type: z.enum(feedbackTypes).optional(),
    search: z.string().optional(),
    assignedSupporterId: z.string().uuid().optional(),
    unassigned: z.coerce.boolean().optional(),
  }),
});

// Leads only — see FeedbackSupportService.assignToSupporter. supporterId:
// null unassigns the item.
export const assignSupportItemSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z.object({ supporterId: z.string().uuid().nullable() }),
});

// Working-stage progression only (logged → acknowledged → investigating);
// resolved/escalated go through their dedicated endpoints.
export const updateSupportStatusSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z.object({
    supportStatus: z.enum(supportStatuses),
    // Optional — emailed to the submitter alongside the generic stage copy.
    note: z.string().max(3000).optional(),
  }),
});

export const supportItemParamSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
});

export const resolveSupportSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  // The note is required — it goes in the resolution email to the end user.
  body: z.object({ note: z.string().min(1).max(3000) }),
});

export const escalateSupportSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  // Severity is required — it's how the product team triages what lands in
  // their queue from IT support.
  body: z.object({
    severity: z.enum(feedbackSeverities),
    note: z.string().max(3000).optional(),
  }),
});

export const notifySubmitterSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  // The note is required — it goes in the email telling the end user it's fixed.
  body: z.object({ note: z.string().min(1).max(3000) }),
});

export const manageFeedbackSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z
    .object({
      status: z.enum(feedbackStatuses).optional(),
      assignedToIds: z.array(z.string().uuid()).max(20).optional(),
      adminResponse: z.string().max(3000).nullable().optional(),
    })
    .refine((b) => Object.keys(b).length > 0, {
      message: "At least one field must be provided",
    }),
});

// Moving a ticket to the project it should have been raised against. The people
// assigned who are on the new project stay; the rest are unassigned.
export const moveFeedbackSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z.object({
    projectId: z.string().uuid(),
  }),
});

export const bulkAssignFeedbackSchema = z.object({
  body: z.object({
    ids: z.array(z.string().uuid()).min(1).max(100),
    assignedToId: z.string().uuid(),
    mode: z.enum(["set", "add"]).default("set"),
  }),
});

export const bulkDeleteFeedbackSchema = z.object({
  body: z.object({
    ids: z.array(z.string().uuid()).min(1).max(100),
  }),
});

export const feedbackIdParamSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
});

export const ticketAttachmentFileSchema = z.object({
  params: z.object({ id: z.string().uuid(), attachmentId: z.string().uuid() }),
});

export const feedbackLinkSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z
    .object({ enabled: z.boolean().optional(), extensionReports: z.boolean().optional() })
    .refine((b) => b.enabled !== undefined || b.extensionReports !== undefined, { message: "Nothing to change" }),
});

// ── Customer reports from the browser extension (public) ────────────────────

export const siteProductSchema = z.object({
  query: z.object({ site: z.string().trim().min(1).max(255) }),
});

// Tickets remembered locally by the browser extension — each id paired with
// the HMAC receipt returned when that report was submitted.
export const extensionMyTicketsSchema = z.object({
  body: z.object({
    tickets: z
      .array(z.object({ id: z.string().uuid(), ticketSecret: z.string().min(16).max(128) }))
      .max(100),
  }),
});

export const customerDraftSchema = z.object({
  params: z.object({ token: z.string().uuid() }),
  body: z
    .object({
      type: z.enum(CUSTOMER_REPORT_TYPES),
      roughDescription: z.string().trim().max(3000).optional(),
      form: z
        .object({ title: z.string().trim().max(200).optional(), description: z.string().trim().max(5000).optional() })
        .default({}),
      answers: z
        .array(z.object({ question: z.string().trim().min(1).max(300), answer: z.string().trim().max(1000) }))
        .max(10)
        .optional(),
      pageUrl: z.string().trim().max(500).optional(),
      browserLog: z.string().trim().max(4000).optional(),
      images: draftImages,
    })
    .refine((b) => Boolean(b.roughDescription || b.form.title || b.form.description), {
      message: "Describe it in your own words first",
      path: ["roughDescription"],
    }),
});

// ── Ticket comment thread (staff side — product team and IT support both use
// these same shapes, mounted on their own route files) ──────────────────────

export const fetchFeedbackCommentsSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
});

// One file in a message: a message's attachments are numbered from 0.
export const commentAttachmentFileSchema = z.object({
  params: z.object({
    id: z.string().uuid(),
    commentId: z.string().min(1).max(128),
    index: z.coerce.number().int().min(0).max(20),
  }),
});

export const addFeedbackCommentSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z.object({
    body: z.string().min(1).max(3000),
    // Firestore doc id of the message being replied to — omitted for a
    // top-level message. Multipart form field, so a plain optional string.
    parentId: z.string().min(1).optional(),
    // Staff-to-staff @mentions, picked from the composer's autocomplete —
    // a multipart form field can only be a string, so the client sends a
    // JSON-encoded array of user ids (parsed in FeedbackCommentController.create,
    // then validated against actual staff access in FeedbackCommentService).
    mentionedUserIds: z.string().max(2000).optional(),
  }),
});

// ── Ticket comment thread (public — the submitter proves ownership with
// either email + emailed OTP code, or the extension's per-ticket secret) ──────

const submitterProofFields = {
  email: z.string().email().max(255).optional(),
  code: z.string().length(6).optional(),
  ticketSecret: z.string().min(16).max(128).optional(),
};
const hasSubmitterProof = (b: { email?: string; code?: string; ticketSecret?: string }) =>
  Boolean(b.ticketSecret || (b.email && b.code));
const PROOF_MESSAGE = "Provide either ticketSecret or email + code";

export const publicFetchCommentsSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z.object(submitterProofFields).refine(hasSubmitterProof, { message: PROOF_MESSAGE }),
});

export const publicAddCommentSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z
    .object({
      ...submitterProofFields,
      // May be empty when the message is just attachments (e.g. a screenshot) —
      // FeedbackCommentService.addForSubmitter requires one or the other.
      body: z.string().max(3000).default(""),
      parentId: z.string().min(1).optional(),
    })
    .refine(hasSubmitterProof, { message: PROOF_MESSAGE }),
});

// The whole conversation emailed to the submitter — same proof of ownership as
// the thread itself. timeZone (IANA, e.g. "Africa/Lagos") only formats the
// timestamps; an unknown one falls back to UTC.
export const publicEmailTranscriptSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z
    .object({
      ...submitterProofFields,
      timeZone: z.string().max(64).optional(),
    })
    .refine(hasSubmitterProof, { message: PROOF_MESSAGE }),
});

// A resolved ticket's one-time satisfaction rating, from the "My Tickets"
// page or the browser extension — same proof of ownership as above.
export const submitRatingSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z
    .object({
      ...submitterProofFields,
      rating: z.number().int().min(1).max(5),
    })
    .refine(hasSubmitterProof, { message: PROOF_MESSAGE }),
});
