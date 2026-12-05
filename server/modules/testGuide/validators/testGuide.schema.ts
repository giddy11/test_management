// modules/testGuide/validators/testGuide.schema.ts
// Request validation for the testing-guide routes. The guide body itself is
// validated by testGuideContent.schema.ts.
import { z } from "zod";
import { TEST_GUIDE_CHECK_STATUSES, TEST_GUIDE_STATUSES } from "../entities/testGuide.entity";
import { testGuideContentSchema, testGuideSourceSchema } from "./testGuideContent.schema";
import { draftImages } from "../../ai/validators/ai.schema";

const uuid = z.string().uuid();
const title = z.string().trim().min(1, "Give the guide a title").max(200);
const feature = z.string().trim().max(200).nullable().optional();

export const idParamSchema = z.object({
  params: z.object({ id: uuid }),
});

export const fetchTestGuidesSchema = z.object({
  query: z.object({
    projectId: uuid,
    status: z.enum(TEST_GUIDE_STATUSES).optional(),
    // "me": only the guides assigned to the caller.
    assignedTo: z.enum(["me"]).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }),
});

export const bulkDeleteGuidesSchema = z.object({
  body: z.object({
    projectId: uuid,
    ids: z.array(uuid).min(1).max(100),
  }),
});

// Publish several guides (or move them back to draft) in one go.
export const bulkGuideStatusSchema = z.object({
  body: z.object({
    projectId: uuid,
    ids: z.array(uuid).min(1).max(100),
    status: z.enum(TEST_GUIDE_STATUSES),
  }),
});

export const createTestGuideSchema = z.object({
  body: z.object({
    projectId: uuid,
    title,
    feature,
    content: testGuideContentSchema,
    source: testGuideSourceSchema.nullable().optional(),
  }),
});

export const updateTestGuideSchema = z.object({
  params: z.object({ id: uuid }),
  body: z
    .object({
      title: title.optional(),
      feature,
      content: testGuideContentSchema.optional(),
      // Replacing a generated guide's content from a newer commit (the
      // extension's refresh) also replaces where it came from.
      source: testGuideSourceSchema.optional(),
    })
    .refine((b) => Object.keys(b).length > 0, { message: "At least one field must be provided" }),
});

const calendarDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-03-31")
  .refine((d) => {
    const t = new Date(`${d}T00:00:00Z`);
    return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
  }, "That date doesn't exist");

// Replaces the whole set of testers on a guide. sectionIds null or left out:
// the whole guide; a list: only those sections.
export const assignGuideSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({
    assignees: z
      .array(
        z.object({
          userId: uuid,
          sectionIds: z
            .array(z.string().trim().min(1).max(64))
            .min(1, "Pick at least one section, or leave it as the whole guide")
            .max(100)
            .nullable()
            .optional(),
          dueDate: calendarDate.nullable().optional(),
        })
      )
      .max(50),
  }),
});

export const setTestGuideStatusSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({ status: z.enum(TEST_GUIDE_STATUSES) }),
});

export const setCheckSchema = z.object({
  params: z.object({ id: uuid, checkId: z.string().trim().min(1).max(64) }),
  body: z
    .object({
      // null clears the tick.
      status: z.enum(TEST_GUIDE_CHECK_STATUSES).nullable(),
      note: z.string().trim().max(2000).nullable().optional(),
    })
    .refine((b) => b.status !== "issue" || Boolean(b.note), {
      message: "Say what went wrong",
      path: ["note"],
    }),
});

// After the tester files a bug or feature request from an issue on a step.
export const linkCheckSchema = z.object({
  params: z.object({ id: uuid, checkId: z.string().trim().min(1).max(64) }),
  body: z
    .object({ bugId: uuid.optional(), featureRequestId: uuid.optional() })
    .refine((b) => Boolean(b.bugId || b.featureRequestId), { message: "Give a bug or a feature request" }),
});

// Add a "retest this fixed bug" check to a guide.
export const addRegressionCheckSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({ bugId: uuid }),
});

// The guides whose steps a bug was filed from.
export const guidesForBugSchema = z.object({
  query: z.object({ projectId: uuid, bugId: uuid }),
});

export const fetchProgressSchema = z.object({
  params: z.object({ id: uuid }),
  query: z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  }),
});

export const readinessSchema = z.object({
  query: z.object({ projectId: uuid }),
});

export const readinessSummarySchema = z.object({
  body: z.object({ projectId: uuid }),
});

// A guide from a written spec and design screenshots. The spec is capped so
// it and two screenshots fit inside the 1 MB body limit.
export const guideFromSpecSchema = z.object({
  body: z.object({
    projectId: uuid,
    request: z.string().trim().max(2000).optional(),
    spec: z.string().trim().min(50, "Paste the spec: at least a few sentences").max(50_000, "The spec is too long (50,000 characters at most)"),
    specName: z.string().trim().max(300).optional(),
    images: draftImages,
  }),
});

// The extension reports what changed in the code since the guide's commit.
export const reportDriftSchema = z.object({
  params: z.object({ id: uuid }),
  body: z.object({
    headCommit: z.string().trim().regex(/^[0-9a-f]{7,64}$/i, "Not a commit hash"),
    branch: z.string().trim().max(200).optional(),
    changedFiles: z.array(z.string().trim().min(1).max(300)).max(5000),
  }),
});
