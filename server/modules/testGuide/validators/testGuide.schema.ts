// modules/testGuide/validators/testGuide.schema.ts
// Request validation for the testing-guide routes. The guide body itself is
// validated by testGuideContent.schema.ts.
import { z } from "zod";
import { TEST_GUIDE_CHECK_STATUSES, TEST_GUIDE_STATUSES } from "../entities/testGuide.entity";
import { testGuideContentSchema, testGuideSourceSchema } from "./testGuideContent.schema";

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
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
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
    })
    .refine((b) => Object.keys(b).length > 0, { message: "At least one field must be provided" }),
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
