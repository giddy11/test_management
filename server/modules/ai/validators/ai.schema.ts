// modules/ai/validators/ai.schema.ts
// Request validation for the AI routes. Every free-text field is length-capped.
import { z } from "zod";
import { AI_PROVIDERS } from "../../../infrastructure/ai/aiProvider";
import { AI_FEATURES } from "../domain/features";
import { MAX_CREDIT_GRANT } from "../domain/credits";
import { BROWSER_ACTIONS, DEFAULT_BROWSER_STEPS, MAX_BROWSER_STEPS } from "../domain/browserTestAgent";

const provider = z.enum(AI_PROVIDERS);
const feature = z.enum(AI_FEATURES);
const modelId = z.string().trim().min(1, "Choose a model").max(200);
// Keys are trimmed: a pasted key often carries a trailing newline.
const apiKey = z.string().trim().max(500);
const baseUrl = z.string().trim().max(500);

// Optional label to tell several keys apart; blank = none.
const keyName = z.string().trim().max(60, "Keep the name under 60 characters").nullable();
const keyId = z.string().uuid();

export const keyParamsSchema = z.object({
  params: z.object({ id: keyId }),
});

export const statusSchema = z.object({
  query: z.object({
    feature: feature.optional(),
  }),
});

const credentialFields = {
  // Optional on update: change the model without retyping the key.
  apiKey: apiKey.optional(),
  // Omitted on update = keep the name.
  name: keyName.optional(),
  model: modelId,
  chatModel: modelId.nullable().optional(),
  baseUrl: baseUrl.nullable().optional(),
  makeActive: z.boolean().optional(),
};

export const addCredentialSchema = z.object({
  body: z.object({ provider, ...credentialFields }),
});

// A saved key's provider never changes, so it isn't accepted here.
export const updateCredentialSchema = z.object({
  params: z.object({ id: keyId }),
  body: z.object(credentialFields),
});

// Models for a typed key, before it is saved.
export const listModelsSchema = z.object({
  body: z.object({
    provider,
    apiKey: apiKey.optional(),
    baseUrl: baseUrl.nullable().optional(),
  }),
});

// Models for a saved key; apiKey / baseUrl try a replacement on it.
export const savedKeyModelsSchema = z.object({
  params: z.object({ id: keyId }),
  body: z.object({
    apiKey: apiKey.optional(),
    baseUrl: baseUrl.nullable().optional(),
  }),
});

// Switching a saved key's model; nothing else about the key changes.
export const setKeyModelSchema = z.object({
  params: z.object({ id: keyId }),
  body: z.object({ model: modelId }),
});

// Short on purpose: favourites are the handful worth switching between.
const MAX_FAVORITE_MODELS = 8;

export const setFavoriteModelsSchema = z.object({
  params: z.object({ id: keyId }),
  body: z.object({
    models: z.array(modelId).max(MAX_FAVORITE_MODELS, `Choose up to ${MAX_FAVORITE_MODELS} favourite models`),
  }),
});

// `since` is the viewer's midnight, so "today" is their day.
export const keyUsageSchema = z.object({
  query: z.object({ since: z.coerce.date() }),
});

export const setFeatureModelSchema = z.object({
  params: z.object({ feature }),
  body: z.object({ keyId, model: modelId }),
});

export const featureParamsSchema = z.object({
  params: z.object({ feature }),
});

// ── Drafts ────────────────────────────────────────────────────────────────────

// Same limits as the bug and feature-request forms themselves, so a form that
// can be filed can always be drafted from.
const optionalText = (max: number) => z.string().trim().max(max).optional();

// Answers to the AI's earlier follow-up questions, carried into the next draft.
const followUpAnswers = z
  .array(z.object({ question: z.string().trim().min(1).max(300), answer: z.string().trim().max(1000) }))
  .max(20)
  .optional();

// "Describe it in your own words" — the assistant's main input.
const roughDescription = optionalText(3000);

// Screenshots for the AI to read: downscaled JPEG/PNG/WebP by the client, so
// two fit well inside the API's 1 MB body limit.
export const draftImages = z
  .array(
    z.object({
      mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]),
      data: z.string().regex(/^[A-Za-z0-9+/=]+$/, "Not base64").max(450_000, "Screenshot too large"),
    })
  )
  .max(2)
  .optional();

// A visual bug from the browser extension: the page, the viewport and what
// the tester marked on the screenshot, in CSS pixels from its top-left corner.
const coordinate = z.number().finite().min(-100_000).max(100_000);
const visualBugContext = z
  .object({
    page: z.string().trim().min(1).max(500),
    viewport: z.object({ width: z.number().int().min(1).max(20_000), height: z.number().int().min(1).max(20_000) }),
    devicePixelRatio: z.number().min(0.1).max(10).optional(),
    fullPage: z.boolean().optional(),
    marks: z
      .array(
        z.object({
          kind: z.enum(["box", "arrow", "pen", "text"]),
          x: coordinate,
          y: coordinate,
          width: coordinate.min(0).optional(),
          height: coordinate.min(0).optional(),
          text: z.string().trim().max(200).optional(),
        })
      )
      .max(20)
      .optional(),
  })
  .optional();

export const bugReportDraftSchema = z.object({
  body: z
    .object({
      projectId: z.string().uuid(),
      roughDescription,
      answers: followUpAnswers,
      // What's already in the form (the tester's own, or an earlier draft they edited).
      form: z
        .object({
          title: optionalText(200),
          description: optionalText(3000),
          stepsToReproduce: z.array(z.string().trim().max(500)).max(30).optional(),
          expectedBehavior: optionalText(2000),
          actualBehavior: optionalText(2000),
          environment: optionalText(255),
        })
        .default({}),
      testCaseId: z.string().uuid().optional(),
      suiteId: z.string().uuid().optional(),
      bugId: z.string().uuid().optional(),
      images: draftImages,
      visual: visualBugContext,
    })
    .refine((b) => Boolean(b.roughDescription || b.form.title || b.form.description || b.images?.length), {
      message: "Describe the problem first",
      path: ["roughDescription"],
    }),
});

export type BugReportDraftBody = z.infer<typeof bugReportDraftSchema>["body"];

export const featureRequestDraftSchema = z.object({
  body: z
    .object({
      projectId: z.string().uuid(),
      roughDescription,
      answers: followUpAnswers,
      form: z
        .object({
          title: optionalText(200),
          description: optionalText(3000),
          category: optionalText(50),
        })
        .default({}),
      // The module picked in the form (a suite of the project).
      suiteId: z.string().uuid().optional(),
      requestId: z.string().uuid().optional(),
    })
    .refine((b) => Boolean(b.roughDescription || b.form.title || b.form.description), {
      message: "Describe your idea first",
      path: ["roughDescription"],
    }),
});

export type FeatureRequestDraftBody = z.infer<typeof featureRequestDraftSchema>["body"];

// Test cases from the Chrome extension: a recorded flow (its actions) or an
// exploratory session (notes, plus the actions taken).
export const testCaseDraftSchema = z.object({
  body: z
    .object({
      projectId: z.string().uuid(),
      suiteId: z.string().uuid().optional(),
      source: z.enum(["flow", "session"]),
      steps: z.array(z.string().trim().max(300)).max(120).optional(),
      notes: optionalText(8000),
      intent: optionalText(1000),
      pageTitle: optionalText(200),
      pageAddress: optionalText(500),
    })
    .refine((b) => Boolean(b.steps?.some((s) => s) || b.notes), {
      message: "Record some steps or write some notes first",
      path: ["steps"],
    }),
});

export type TestCaseDraftBody = z.infer<typeof testCaseDraftSchema>["body"];

// "Explain this failure" in the request inspector: one request from a browser
// log, with the errors after it, the other requests around it and the steps.
// Bodies are the extension's short copies (3,000 characters at most).
export const failureExplainSchema = z.object({
  body: z.object({
    projectId: z.string().uuid(),
    request: z.object({
      method: z.string().trim().min(1).max(16),
      url: z.string().trim().min(1).max(600),
      status: z.number().int().min(0).max(999),
      ms: z.number().int().min(0).max(10_000_000),
      error: optionalText(300),
      sent: z.string().max(4000).optional(),
      sentCut: z.boolean().optional(),
      answer: z.string().max(4000).optional(),
      answerCut: z.boolean().optional(),
    }),
    consoleErrors: z.array(z.string().trim().max(1500)).max(8).optional(),
    otherRequests: z.array(z.string().trim().max(300)).max(20).optional(),
    steps: z.array(z.string().trim().max(300)).max(20).optional(),
    ticket: z.object({ title: optionalText(200), description: optionalText(3000) }).optional(),
    page: optionalText(500),
    browser: optionalText(255),
  }),
});

export type FailureExplainBody = z.infer<typeof failureExplainSchema>["body"];

// "Explain" on a console error (the AI error detective): one error from a
// browser log with its stack, how often it happened (similar errors are
// grouped), the request that likely caused it and what came just before.
// The extension keeps a message and its stack frames to 2,000 characters.
export const errorExplainSchema = z.object({
  body: z.object({
    projectId: z.string().uuid(),
    error: z.object({
      level: z.enum(["error", "warn", "exception", "rejection"]),
      message: z.string().trim().min(1).max(4000),
      count: z.number().int().min(1).max(100_000),
      cut: z.boolean().optional(),
    }),
    likelyRequest: optionalText(600),
    otherErrors: z.array(z.string().trim().max(1500)).max(8).optional(),
    otherRequests: z.array(z.string().trim().max(300)).max(20).optional(),
    steps: z.array(z.string().trim().max(300)).max(20).optional(),
    ticket: z.object({ title: optionalText(200), description: optionalText(3000) }).optional(),
    page: optionalText(500),
    browser: optionalText(255),
  }),
});

export type ErrorExplainBody = z.infer<typeof errorExplainSchema>["body"];

// "Run with AI" in the browser extension: one action of the agent that carries
// out a test case in the tester's tab. Sized to fit the API's 1 MB body limit:
// the page outline, one screenshot and the actions so far.
const browserHistoryEntry = z.object({
  action: z.enum(BROWSER_ACTIONS),
  caseStep: z.number().int().min(0).max(200).default(0),
  ref: z.number().int().min(0).max(100_000).default(0),
  label: z.string().max(300).default(""),
  text: z.string().max(500).default(""),
  key: z.string().max(20).default(""),
  url: z.string().max(500).default(""),
  thought: z.string().max(400).default(""),
  outcome: z.string().max(500).default(""),
});

export const browserTestStepSchema = z.object({
  body: z
    .object({
      projectId: z.string().uuid(),
      testCaseId: z.string().uuid(),
      // What the tester told the AI (test data to use, say).
      notes: optionalText(2000),
      page: z.object({
        url: z.string().trim().min(1).max(2000),
        title: z.string().trim().max(300).default(""),
        outline: z.string().max(40_000),
      }),
      images: draftImages,
      history: z.array(browserHistoryEntry).max(MAX_BROWSER_STEPS),
      maxSteps: z.number().int().min(5).max(MAX_BROWSER_STEPS).default(DEFAULT_BROWSER_STEPS),
    })
    .refine((b) => b.history.length < b.maxSteps, { message: "This run has used all its actions", path: ["history"] }),
});

export type BrowserTestStepBody = z.infer<typeof browserTestStepSchema>["body"];

// ── Announcements (the platform owner's page) ─────────────────────────────────
// Same limits as the banner and what's-new forms (modules/siteBanner, modules/appUpdate).

export const bannerDraftSchema = z.object({
  body: z.object({
    // What's in the Message box so far.
    message: z.string().trim().min(1, "Type a few words first").max(500),
    // What the AI already wrote for these words, when asked for another version.
    passedOver: z.array(z.string().trim().min(1).max(500)).max(5).optional(),
    // The admin's own date and time, so "tonight" means something.
    localTime: optionalText(120),
  }),
});

export type BannerDraftBody = z.infer<typeof bannerDraftSchema>["body"];

export const announcementDraftSchema = z.object({
  body: z
    .object({
      // Roomier than the other assistants' box: a changelog gets pasted here.
      roughDescription: optionalText(10_000),
      answers: followUpAnswers,
      // The updates already in the form, in order: the AI refers to them by number.
      updates: z
        .array(z.object({ title: optionalText(200), body: optionalText(5000), audience: z.enum(["all", "admins", "custom"]).optional() }))
        .max(30)
        .optional(),
    })
    .refine((b) => Boolean(b.roughDescription || b.updates?.some((u) => u.title || u.body)), {
      message: "Describe what changed first",
      path: ["roughDescription"],
    }),
});

export type AnnouncementDraftBody = z.infer<typeof announcementDraftSchema>["body"];

// ── Usage report ──────────────────────────────────────────────────────────────

export const usageReportSchema = z.object({
  query: z.object({
    days: z.coerce
      .number()
      .int()
      .refine((n): n is 7 | 30 | 90 => n === 7 || n === 30 || n === 90, "Choose 7, 30 or 90 days")
      .default(30),
  }),
});

// ── Tokens ───────────────────────────────────────────────────────────────────

const pageQuery = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};

export const myCreditsSchema = z.object({
  query: z.object(pageQuery),
});

export const clearCreditHistorySchema = z.object({
  body: z.object({ dryRun: z.boolean().optional() }),
});

export const creditAccountsSchema = z.object({
  query: z.object({ ...pageQuery, search: z.string().trim().max(100).optional() }),
});

export const grantCreditsSchema = z.object({
  body: z.object({
    userId: z.string().uuid(),
    amount: z
      .number()
      .int("Use a whole number of tokens")
      .min(-MAX_CREDIT_GRANT)
      .max(MAX_CREDIT_GRANT)
      .refine((n) => n !== 0, "Enter a number of tokens other than 0"),
    note: z.string().trim().max(300).nullable().optional(),
  }),
});

export const creditMeteringSchema = z.object({
  body: z.object({ metered: z.boolean() }),
});

export type AddCredentialBody = z.infer<typeof addCredentialSchema>["body"];
export type UpdateCredentialBody = z.infer<typeof updateCredentialSchema>["body"];
export type ListModelsBody = z.infer<typeof listModelsSchema>["body"];
export type SavedKeyModelsBody = z.infer<typeof savedKeyModelsSchema>["body"];
