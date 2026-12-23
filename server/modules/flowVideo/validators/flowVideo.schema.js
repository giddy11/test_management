// modules/flowVideo/validators/flowVideo.schema.js
const { z } = require("zod");
const { enums } = require("../../../config/constants");
const { MAX: FLOW } = require("../domain/userFlow");

// The most a transcript holds, in characters. A 100 MB video is about 13 minutes
// of speech, around 15,000 characters; this leaves room for a long edit.
const TRANSCRIPT_MAX = 100_000;
const transcript = z.string().max(TRANSCRIPT_MAX, `A transcript can be at most ${TRANSCRIPT_MAX.toLocaleString("en-US")} characters`);

const listSchema = z.object({
  query: z.object({ projectId: z.string().uuid() }),
});

const idParamSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
});

// The video itself arrives as a file (multer); these are the form fields next
// to it, so every value is a string.
const createSchema = z.object({
  body: z.object({
    projectId: z.string().uuid(),
    title: z.string().trim().min(1, "Give the video a title").max(200),
    description: z.string().trim().max(2000).optional(),
    pageUrl: z.string().trim().max(500).optional(),
    durationSeconds: z.coerce.number().int().min(0).max(86_400).optional(),
    // What was said, if the recorder wrote it down (optional).
    transcript: transcript.optional(),
  }),
});

const updateSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z
    .object({
      title: z.string().trim().min(1).max(200).optional(),
      description: z.string().trim().max(2000).nullable().optional(),
      // null or "" takes the transcript off.
      transcript: transcript.nullable().optional(),
    })
    .refine((b) => b.title !== undefined || b.description !== undefined || b.transcript !== undefined, "Nothing to change"),
});

// Moving a video to the project it should have been shared to.
const moveSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z.object({ projectId: z.string().uuid() }),
});

// POST /flow-videos/clean-transcript — "Clean up with AI" on a transcript, which may not be
// saved yet (so it names the project, not a video). The same ceiling as a saved transcript;
// the service refuses what is too long for the AI to clean at once.
const cleanTranscriptSchema = z.object({
  body: z.object({
    projectId: z.string().uuid(),
    transcript: z.string().min(1, "There is no transcript to clean up").max(TRANSCRIPT_MAX, `A transcript can be at most ${TRANSCRIPT_MAX.toLocaleString("en-US")} characters`),
    title: z.string().trim().max(200).optional(),
    description: z.string().trim().max(2000).optional(),
  }),
});

// POST /flow-videos/bulk-delete — several of one project's videos at once. A
// project keeps at most 100, so that is the most it can hold to delete.
const bulkDeleteSchema = z.object({
  body: z.object({
    projectId: z.string().uuid(),
    ids: z.array(z.string().uuid()).min(1).max(100),
  }),
});

// What a video can be linked to: a bug, a feature request or a ticket.
const itemType = z.enum(enums.ticketType);

// POST /flow-videos/:id/links — this video shows that item.
const addLinkSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z.object({ itemType, itemId: z.string().uuid() }),
});

const removeLinkSchema = z.object({
  params: z.object({ id: z.string().uuid(), linkId: z.string().uuid() }),
});

// GET /flow-videos/linked?type=&id= — the videos on one bug, feature request or ticket.
const linkedSchema = z.object({
  query: z.object({ type: itemType, id: z.string().uuid() }),
});

// ── Sharing outside the organisation ─────────────────────────────────────────

const shareParamSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
});

// PUT /flow-videos/:id/sharing/link — who can open the video with its link.
const setLinkAccessSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z.object({ access: z.enum(["restricted", "anyone"]) }),
});

// POST /flow-videos/:id/sharing/invites — send these people their link by email.
const inviteSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z.object({
    emails: z
      .array(z.string().trim().toLowerCase().email("Enter a valid email address").max(254))
      .min(1, "Add at least one email address")
      .max(20, "Share with at most 20 people at a time"),
    // The sender's own words, shown in the email.
    message: z.string().trim().max(500).optional(),
  }),
});

const inviteParamSchema = z.object({
  params: z.object({ id: z.string().uuid(), inviteId: z.string().uuid() }),
});

// GET /public/flow-videos/:token — the key in a share link. Only the shape is
// checked here (so junk never reaches the database); whether it opens anything
// is the service's answer.
const watchSchema = z.object({
  params: z.object({ token: z.string().min(20).max(64).regex(/^[A-Za-z0-9_-]+$/) }),
});

// ── The user flow, edited by hand ────────────────────────────────────────────

// PUT /flow-videos/:id/user-flow — the whole flow as the person left it. Same
// limits as what the AI may write (see domain/userFlow.ts), so an edit can't hold
// anything a generated flow couldn't.
const flowList = z.array(z.string().trim().min(1).max(FLOW.item)).max(FLOW.list).default([]);

const userFlowStepSchema = z.object({
  title: z.string().trim().min(1, "Every step needs a title").max(FLOW.step),
  detail: z.string().trim().max(FLOW.detail).default(""),
  expected: z.string().trim().max(FLOW.expected).default(""),
  // Seconds into the video, or null when the step has no moment.
  at: z.number().int().min(0).max(86_400).nullable().default(null),
});

const updateUserFlowSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z.object({
    title: z.string().trim().min(1, "Give the flow a title").max(FLOW.title),
    summary: z.string().trim().max(FLOW.summary).default(""),
    before: flowList,
    steps: z.array(userFlowStepSchema).min(1, "A flow needs at least one step").max(FLOW.steps),
    tips: flowList,
    toCheck: flowList,
  }),
});

// What each picture in an upload shows, as a JSON list in the "meta" field (the
// pictures themselves are the "shots" files, in the same order): when in the video,
// where the pointer was (0..1 across and down the picture), what was clicked.
const MAX_SHOTS_PER_REQUEST = 8;
const shotMeta = z.object({
  atMs: z.number().int().min(0).max(86_400_000),
  x: z.number().min(0).max(1).nullable().optional(),
  y: z.number().min(0).max(1).nullable().optional(),
  label: z.string().trim().max(200).default(""),
  pageUrl: z.string().trim().max(2000).optional(),
});
const addShotsSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z.object({
    meta: z
      .string()
      .transform((text, ctx) => {
        try {
          return JSON.parse(text);
        } catch {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: "meta must be a JSON list" });
          return z.NEVER;
        }
      })
      .pipe(z.array(shotMeta).min(1).max(MAX_SHOTS_PER_REQUEST)),
  }),
});
const shotParamSchema = z.object({
  params: z.object({ id: z.string().uuid(), shotId: z.string().uuid() }),
});
const updateShotSchema = z.object({
  params: z.object({ id: z.string().uuid(), shotId: z.string().uuid() }),
  body: z.object({ label: z.string().trim().max(200) }),
});

// POST /flow-videos/:id/narrations — record the transcript in one of the AI's voices.
const createNarrationSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z.object({ voice: z.string().trim().min(1, "Choose a voice").max(40) }),
});
const narrationParamSchema = z.object({
  params: z.object({ id: z.string().uuid(), narrationId: z.string().uuid() }),
});

module.exports = {
  TRANSCRIPT_MAX,
  createNarrationSchema,
  narrationParamSchema,
  addShotsSchema,
  shotParamSchema,
  updateShotSchema,
  updateUserFlowSchema,
  shareParamSchema,
  setLinkAccessSchema,
  inviteSchema,
  inviteParamSchema,
  watchSchema,
  listSchema,
  idParamSchema,
  createSchema,
  updateSchema,
  moveSchema,
  bulkDeleteSchema,
  cleanTranscriptSchema,
  addLinkSchema,
  removeLinkSchema,
  linkedSchema,
};
