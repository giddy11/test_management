// modules/ai/services/ticketDraft.service.ts
// The AI Bug & Feature Request Assistant: turns the user's own words into a
// structured draft of the bug or feature-request form, with follow-up
// questions and the fields that are the AI's suggestion marked as such.
//
// Access is exactly what filing the ticket needs (DraftContextService
// .assertCanDraft, the same check BugService / FeatureRequestService use), and
// all background comes through access-checked services. Nothing is saved:
// the draft fills the form, and the user files it the ordinary way.
import { AiService } from "./ai.service";
import { DraftContextService } from "./draftContext.service";
import {
  BUG_REPORT_SYSTEM_PROMPT,
  bugReportJsonSchema,
  bugReportReplySchema,
  buildBugReportPrompt,
  evidenceText,
  finishBugReport,
} from "../domain/bugReportDraft";
import {
  FEATURE_REQUEST_SYSTEM_PROMPT,
  featureRequestJsonSchema,
  featureRequestReplySchema,
  buildFeatureRequestPrompt,
  finishFeatureRequest,
} from "../domain/featureRequestDraft";
import {
  TEST_CASE_SYSTEM_PROMPT,
  buildTestCasePrompt,
  finishTestCases,
  testCaseJsonSchema,
  testCaseReplySchema,
} from "../domain/testCaseDraft";
import {
  buildCustomerReportPrompt,
  customerReportJsonSchema,
  customerReportReplySchema,
  customerReportSystemPrompt,
  finishCustomerReport,
  type CustomerReportDraft,
  type CustomerReportType,
} from "../domain/customerReportDraft";
import {
  ERROR_EXPLAIN_SYSTEM_PROMPT,
  FAILURE_EXPLAIN_SYSTEM_PROMPT,
  buildErrorExplainPrompt,
  buildFailureExplainPrompt,
  errorExplainJsonSchema,
  failureExplainJsonSchema,
  failureExplainReplySchema,
  finishErrorExplanation,
  finishFailureExplanation,
} from "../domain/failureExplain";
import { AiRequestError } from "../domain/aiErrors";
import type { FollowUpAnswer, SuiteContext, TestCaseContext } from "../domain/draftContext";
import type { BugReportDraftDTO, FailureExplanationDTO, FeatureRequestDraftDTO, TestCaseDraftDTO } from "../dto/ai.dto";
import type { BugReportDraftBody, ErrorExplainBody, FailureExplainBody, FeatureRequestDraftBody, TestCaseDraftBody } from "../validators/ai.schema";
import type { Actor } from "../../../shared/types/actor";

// Used to find similar earlier tickets: the title if there is one, else the
// start of what the user wrote.
const searchTitle = (title: string | undefined, rough: string | undefined) =>
  (title?.trim() || rough?.trim().split(/\n/)[0] || "").slice(0, 200);

export class TicketDraftService {
  static Instance = new TicketDraftService();

  constructor(
    private readonly ai: AiService = AiService.Instance,
    private readonly context: DraftContextService = DraftContextService.Instance
  ) {}

  async bugReport(actor: Actor, body: BugReportDraftBody): Promise<BugReportDraftDTO> {
    const project = await this.context.assertCanDraft(actor, body.projectId);

    let testCase: TestCaseContext | null = null;
    let suite: SuiteContext | null = null;
    if (body.testCaseId) {
      ({ testCase, suite } = await this.context.testCase(actor, body.testCaseId, body.projectId));
    } else if (body.suiteId) {
      suite = await this.context.suite(actor, body.suiteId, body.projectId);
    }
    const similar = await this.context.similarBugs(actor, {
      projectId: body.projectId,
      title: searchTitle(body.form.title, body.roughDescription),
      excludeId: body.bugId,
    });

    const input = {
      roughDescription: body.roughDescription,
      form: { ...body.form, stepsToReproduce: body.form.stepsToReproduce?.filter((s) => s.length > 0) },
      answers: body.answers,
      projectDescription: project.description,
      suite,
      testCase,
      similar,
      screenshots: body.images?.length ?? 0,
      visual: body.visual ?? null,
    };
    const result = await this.ai.generateJson(actor, {
      feature: "bug_report_draft",
      projectId: body.projectId,
      system: BUG_REPORT_SYSTEM_PROMPT,
      prompt: buildBugReportPrompt(input),
      images: body.images,
      schema: bugReportReplySchema,
      schemaName: "bug_report",
      jsonSchema: bugReportJsonSchema as unknown as Record<string, unknown>,
      maxOutputTokens: 8000,
      rejectionHints: [
        {
          includes: "was empty",
          message: "The AI couldn't write a report from that. Add a sentence or two about what went wrong and try again.",
        },
      ],
    });

    return {
      // Suggested investigation may cite only what the tester and the extension sent.
      ...finishBugReport(result.data, { text: evidenceText(input), screenshots: input.screenshots, visual: input.visual }),
      provider: result.provider,
      model: result.model,
      creditsCharged: result.creditsCharged,
      imagesIgnored: result.imagesIgnored,
    };
  }

  async featureRequest(actor: Actor, body: FeatureRequestDraftBody): Promise<FeatureRequestDraftDTO> {
    const project = await this.context.assertCanDraft(actor, body.projectId);
    const suite = body.suiteId ? await this.context.suite(actor, body.suiteId, body.projectId) : null;
    const similar = await this.context.similarFeatureRequests(actor, {
      projectId: body.projectId,
      title: searchTitle(body.form.title, body.roughDescription),
      excludeId: body.requestId,
    });

    const result = await this.ai.generateJson(actor, {
      feature: "feature_request_draft",
      projectId: body.projectId,
      system: FEATURE_REQUEST_SYSTEM_PROMPT,
      prompt: buildFeatureRequestPrompt({
        roughDescription: body.roughDescription,
        form: body.form,
        answers: body.answers,
        projectDescription: project.description,
        suite,
        similar,
      }),
      schema: featureRequestReplySchema,
      schemaName: "feature_request",
      jsonSchema: featureRequestJsonSchema as unknown as Record<string, unknown>,
      maxOutputTokens: 8000,
      rejectionHints: [
        {
          includes: "was empty",
          message: "The AI couldn't shape a request from that. Add a sentence or two about what you'd like and why, then try again.",
        },
      ],
    });

    return { ...finishFeatureRequest(result.data), provider: result.provider, model: result.model, creditsCharged: result.creditsCharged };
  }

  // A customer's report from the browser extension, without an account. The
  // caller (FeedbackService.customerDraft) has checked the project's form link
  // and that it takes extension reports. There's no person to act as, so the
  // request runs as the project with no permissions: the organisation's key
  // only (never anyone's own key), logged and counted against the project's
  // owner. No other ticket or person is sent.
  async customerReport(
    project: { id: string; ownerId: string; organizationId: string | null; description: string | null },
    body: {
      type: CustomerReportType;
      roughDescription?: string;
      form: { title?: string; description?: string };
      answers?: FollowUpAnswer[];
      pageUrl?: string;
      browserLog?: string;
      images?: { mimeType: "image/jpeg" | "image/png" | "image/webp"; data: string }[];
    }
  ): Promise<CustomerReportDraft & { imagesIgnored: boolean }> {
    const actor: Actor = { id: project.ownerId, role: "customer", organizationId: project.organizationId };
    try {
      const result = await this.ai.generateJson(actor, {
        feature: "customer_report_draft",
        projectId: project.id,
        system: customerReportSystemPrompt(body.type),
        prompt: buildCustomerReportPrompt({
          type: body.type,
          roughDescription: body.roughDescription,
          form: body.form,
          answers: body.answers,
          projectDescription: project.description,
          pageUrl: body.pageUrl,
          browserLog: body.browserLog,
          screenshots: body.images?.length ?? 0,
        }),
        images: body.images,
        schema: customerReportReplySchema,
        schemaName: "customer_report",
        jsonSchema: customerReportJsonSchema as unknown as Record<string, unknown>,
        maxOutputTokens: 4000,
        // The customer can't top up the owner's tokens: charge what's left, never block.
        allowEmptyBalance: true,
        rejectionHints: [
          {
            includes: "was empty",
            message: "The AI couldn't write it up from that. Add a sentence or two in your own words and try again.",
          },
        ],
      });
      return { ...finishCustomerReport(result.data), imagesIgnored: result.imagesIgnored };
    } catch (err) {
      // The customer can't fix the organisation's AI setup: say so plainly,
      // without its details (no key, out of tokens, provider trouble).
      if (err instanceof AiRequestError && err.reason !== "bad_output") {
        // The real cause stays server-side. no_key and no_credits are thrown
        // before AiService's own failure log, so log every case here.
        console.warn(
          `[ai] customer_report_draft unavailable (${err.reason}) project=${project.id} owner=${project.ownerId} ` +
            `org=${project.organizationId ?? "none"}: ${err.message}`
        );
        throw new AiRequestError("AI help isn't available for this product right now. You can still write it yourself and send it.", 503, err.reason);
      }
      throw err;
    }
  }

  // "Explain this failure" in the web app's request inspector: one request
  // from a browser log attached to a bug or ticket. Same access as filing a
  // ticket in the project. Nothing is saved.
  async explainFailure(actor: Actor, body: FailureExplainBody): Promise<FailureExplanationDTO> {
    const project = await this.context.assertCanDraft(actor, body.projectId);

    const result = await this.ai.generateJson(actor, {
      feature: "failure_explain",
      projectId: body.projectId,
      system: FAILURE_EXPLAIN_SYSTEM_PROMPT,
      prompt: buildFailureExplainPrompt({
        projectDescription: project.description,
        request: body.request,
        consoleErrors: body.consoleErrors,
        otherRequests: body.otherRequests,
        steps: body.steps,
        ticket: body.ticket,
        page: body.page,
        browser: body.browser,
      }),
      schema: failureExplainReplySchema,
      schemaName: "failure_explanation",
      jsonSchema: failureExplainJsonSchema as unknown as Record<string, unknown>,
      maxOutputTokens: 6000,
      rejectionHints: [
        {
          includes: "was empty",
          message: "The AI couldn't explain this one. Try again, or pick a request with a copy of its answer.",
        },
      ],
    });

    return { ...finishFailureExplanation(result.data), provider: result.provider, model: result.model, creditsCharged: result.creditsCharged };
  }

  // "Explain" on a console error in a browser log (the AI error detective):
  // the problem, the likely cause, where to look (from the stack frames only:
  // any other file name is taken out) and a fix. Same feature, access and
  // pricing as "Explain this failure". Nothing is saved.
  async explainError(actor: Actor, body: ErrorExplainBody): Promise<FailureExplanationDTO> {
    const project = await this.context.assertCanDraft(actor, body.projectId);

    const result = await this.ai.generateJson(actor, {
      feature: "failure_explain",
      projectId: body.projectId,
      system: ERROR_EXPLAIN_SYSTEM_PROMPT,
      prompt: buildErrorExplainPrompt({
        projectDescription: project.description,
        error: body.error,
        likelyRequest: body.likelyRequest,
        otherErrors: body.otherErrors,
        otherRequests: body.otherRequests,
        steps: body.steps,
        ticket: body.ticket,
        page: body.page,
        browser: body.browser,
      }),
      schema: failureExplainReplySchema,
      schemaName: "error_explanation",
      jsonSchema: errorExplainJsonSchema as unknown as Record<string, unknown>,
      maxOutputTokens: 6000,
      rejectionHints: [
        {
          includes: "was empty",
          message: "The AI couldn't explain this error. Try again.",
        },
      ],
    });

    // File names may only come from the stacks the model was shown.
    const stacks = [body.error.message, ...(body.otherErrors ?? [])];
    return { ...finishErrorExplanation(result.data, stacks), provider: result.provider, model: result.model, creditsCharged: result.creditsCharged };
  }

  // Test cases from the Chrome extension (a recorded flow or a testing
  // session). Same access as filing a ticket in the project; the suite, if
  // given, must belong to it.
  async testCases(actor: Actor, body: TestCaseDraftBody): Promise<TestCaseDraftDTO> {
    const project = await this.context.assertCanDraft(actor, body.projectId);
    const suite = body.suiteId ? await this.context.suite(actor, body.suiteId, body.projectId) : null;

    const result = await this.ai.generateJson(actor, {
      feature: "test_case_draft",
      projectId: body.projectId,
      system: TEST_CASE_SYSTEM_PROMPT,
      prompt: buildTestCasePrompt({
        source: body.source,
        steps: body.steps,
        notes: body.notes,
        intent: body.intent,
        pageTitle: body.pageTitle,
        pageAddress: body.pageAddress,
        projectDescription: project.description,
        suite,
      }),
      schema: testCaseReplySchema,
      schemaName: "test_cases",
      jsonSchema: testCaseJsonSchema as unknown as Record<string, unknown>,
      maxOutputTokens: 8000,
      rejectionHints: [
        {
          includes: "no usable test cases",
          message: "The AI couldn't write test cases from that. Record a few more steps or add notes about what you checked, then try again.",
        },
      ],
    });

    return { ...finishTestCases(result.data, body.source), provider: result.provider, model: result.model, creditsCharged: result.creditsCharged };
  }
}
