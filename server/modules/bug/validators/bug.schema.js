// modules/bug/validators/bug.schema.js
const { z } = require("zod");
const { enums, BugSeverity, BugPriority } = require("../../../config/constants");
const { dateRangeQuery } = require("../../../shared/utils/dateRange");

const createBugSchema = z.object({
  body: z.object({
    projectId: z.string().uuid(),
    title: z.string().min(1).max(200),
    description: z.string().min(1).max(3000),
    stepsToReproduce: z.array(z.string().min(1).max(500)).max(30).optional(),
    expectedBehavior: z.string().max(2000).optional(),
    actualBehavior: z.string().max(2000).optional(),
    environment: z.string().max(255).optional(),
    severity: z.enum(enums.bugSeverity).default(BugSeverity.MINOR),
    priority: z.enum(enums.bugPriority).default(BugPriority.MEDIUM),
    testCaseId: z.string().uuid().optional(),
    testRunId: z.string().uuid().optional(),
  }),
});

// One PATCH covers both triage (status/severity/priority/assignee — managers
// only) and correcting the report itself (title … testCaseId — the reporter or
// a manager). The permission split lives in BugService.manageBug. Optional text
// fields are nullable so a mistaken value can be cleared, not just replaced.
const manageBugSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z
    .object({
      status: z.enum(enums.bugStatus).optional(),
      severity: z.enum(enums.bugSeverity).optional(),
      priority: z.enum(enums.bugPriority).optional(),
      assignedToId: z.string().uuid().nullable().optional(),
      // Explicit fix order — 1 first, then 2, 3, ... null clears it. Distinct
      // from `priority` above (urgency), which is a fixed enum.
      fixOrder: z.coerce.number().int().min(1).nullable().optional(),
      title: z.string().min(1).max(200).optional(),
      description: z.string().min(1).max(3000).optional(),
      stepsToReproduce: z.array(z.string().min(1).max(500)).max(30).optional(),
      expectedBehavior: z.string().max(2000).nullable().optional(),
      actualBehavior: z.string().max(2000).nullable().optional(),
      environment: z.string().max(255).nullable().optional(),
      testCaseId: z.string().uuid().nullable().optional(),
    })
    .refine((b) => Object.keys(b).length > 0, {
      message: "At least one field must be provided",
    }),
});

const bulkAssignBugsSchema = z.object({
  body: z.object({
    ids: z.array(z.string().uuid()).min(1).max(100),
    assignedToId: z.string().uuid(),
  }),
});

const bulkDeleteBugsSchema = z.object({
  body: z.object({
    ids: z.array(z.string().uuid()).min(1).max(100),
  }),
});

// Moving a bug to the project it should have been reported in (an admin fixing a
// report that landed in the wrong one). assignedToId is the assignee on the NEW
// project: left out, the current assignee stays if they are on it and the bug is
// unassigned if not; null unassigns on purpose.
const moveBugSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z.object({
    projectId: z.string().uuid(),
    assignedToId: z.string().uuid().nullable().optional(),
  }),
});

const idParamSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
});

const codeParamSchema = z.object({
  // "BF-20260714-009", or the older dateless "BF-009" (see shared/utils/referenceCode).
  params: z.object({ code: z.string().regex(/^BF-(?:\d{8}-)?\d+$/i, "Invalid reference code") }),
});

const fetchBugsSchema = z.object({
  query: dateRangeQuery({
    projectId: z.string().uuid(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    status: z.enum(enums.bugStatus).optional(),
    severity: z.enum(enums.bugSeverity).optional(),
    priority: z.enum(enums.bugPriority).optional(),
    assignedToId: z.string().uuid().optional(),
    search: z.string().optional(),
    // Which field `search` is matched against. "page": a page address in the
    // bug's environment or description (the Chrome extension writes the page
    // into both), for "open bugs on this page".
    searchBy: z.enum(["title", "reporter", "assignee", "suite", "page"]).default("title"),
    // Narrows to bugs not yet Fixed/Verified/Closed — the tab-count "pending" figure.
    pending: z.coerce.boolean().optional(),
  }),
});

const commentSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z.object({
    body: z.string().min(1),
    // Firestore doc id of the comment being replied to — omitted/undefined for
    // a top-level comment.
    parentId: z.string().min(1).optional(),
    // @mentioned users, picked from the composer's autocomplete — validated
    // against project membership server-side (see BugService._resolveMentions).
    mentionedUserIds: z.array(z.string().uuid()).max(20).optional(),
  }),
});

const editCommentSchema = z.object({
  params: z.object({ id: z.string().uuid(), commentId: z.string().min(1) }),
  body: z.object({
    body: z.string().min(1),
  }),
});

const reactionSchema = z.object({
  params: z.object({ id: z.string().uuid(), commentId: z.string().min(1) }),
  body: z.object({
    // null clears the caller's own reaction.
    reaction: z.enum(["like", "dislike"]).nullable(),
  }),
});

const fetchCommentsSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  query: z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }),
});

// commentId is a Firestore document id, not a uuid — plain non-empty string.
const commentIdParamSchema = z.object({
  params: z.object({ id: z.string().uuid(), commentId: z.string().min(1) }),
});

module.exports = {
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
};
