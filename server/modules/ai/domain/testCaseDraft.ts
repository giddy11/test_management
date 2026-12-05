// modules/ai/domain/testCaseDraft.ts
// Test cases from what a tester did in the browser (feature: test_case_draft),
// for the ServiceDesk4u Chrome extension:
//
//   source "flow"    — a flow the tester recorded on purpose (click, type,
//                      choose, go to…): one test case, its steps rewritten
//                      clearly, with the expected result of the flow.
//   source "session" — an exploratory testing session: the charter, the
//                      tester's notes and what they did. Several test cases
//                      worth keeping, so the exploration can be repeated.
//
// Nothing is saved: the tester reviews each case, picks a suite and saves the
// ones they want through the ordinary POST /test-cases.
import { z } from "zod";
import { fit, looseChoice, looseList, looseText } from "./lenient";
import { inert, joinSections, section } from "./prompt";
import { projectSection, suiteSection, UNTRUSTED_RULE, type SuiteContext } from "./draftContext";

// The test-case form's own limits (modules/testCase/validators).
const LIMITS = { title: 200, description: 5000, step: 500, expectedResult: 2000 };
const MAX_STEPS = 30;
const MAX_TAGS = 5;
const TAG_MAX = 40;
const QUESTION_MAX = 200;
export const MAX_CASES = { flow: 1, session: 8 } as const;

export const TEST_CASE_PRIORITIES = ["Low", "Medium", "High", "Critical"] as const;
export type TestCasePriority = (typeof TEST_CASE_PRIORITIES)[number];

const caseSchema = z.object({
  title: looseText,
  description: looseText,
  steps: looseList(looseText),
  expectedResult: looseText,
  priority: looseChoice(TEST_CASE_PRIORITIES, "Medium"),
  tags: looseList(looseText),
  basedOn: looseText,
});

export const testCaseReplySchema = z.object({
  cases: looseList(caseSchema).refine((c) => c.some((x) => x.title.trim() && x.steps.some((s) => s.trim())), "there were no usable test cases"),
  followUpQuestions: looseList(looseText),
});
export type TestCaseReply = z.infer<typeof testCaseReplySchema>;

const str = (description: string) => ({ type: "string", description });

export const testCaseJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["cases", "followUpQuestions"],
  properties: {
    cases: {
      type: "array",
      maxItems: MAX_CASES.session,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "description", "steps", "expectedResult", "priority", "tags", "basedOn"],
        properties: {
          title: str("What the case checks, under 100 characters, e.g. \"Saving a contact with no email shows a validation message\"."),
          description: str("One or two sentences: what this case covers and any setup it needs (account, data). Empty string if nothing to add."),
          steps: { type: "array", maxItems: MAX_STEPS, description: "Numbered actions a tester can follow, one action each, no numbering in the text.", items: { type: "string" } },
          expectedResult: str("What should happen when the steps are followed. Specific and checkable."),
          priority: { type: "string", enum: [...TEST_CASE_PRIORITIES] },
          tags: { type: "array", maxItems: MAX_TAGS, description: "Up to 5 short tags, e.g. the feature area. Can be empty.", items: { type: "string" } },
          basedOn: str("Which notes or actions this case comes from, in a few words, so the tester can check it. Empty string for a recorded flow."),
        },
      },
    },
    followUpQuestions: {
      type: "array",
      maxItems: 3,
      description: "Up to 3 questions where the expected result can't be known from the material (e.g. what message should appear). Empty list if clear.",
      items: { type: "string" },
    },
  },
} as const;

export const TEST_CASE_SYSTEM_PROMPT = `You write manual test cases for a test-management tool from what a tester actually did in the app's web pages.

The tester reviews every case and saves it under their own name. Write as a careful QA engineer would, plainly, and never mention AI.

Use only the material given: <recorded_flow> (the actions captured in the browser, in order), <notes> (the tester's own notes and charter), <intent> (what the tester says the flow is meant to check), the page title and address, and <project>/<suite> as background. Don't invent features, fields, messages, data or business rules that the material doesn't show.

Steps:
- One action per step, in the imperative ("Click Save", "Enter a past date in Start date"). No numbering in the text.
- Merge noise from the recording (repeated clicks on the same thing, focus changes, scrolling) into one meaningful step.
- Where the recording shows a typed value, keep it as test data ("Enter \\"jane@example.com\\" in Email"); a value shown as <hidden> or a password must be described, never guessed ("Enter the user's password").
- Navigation to a page becomes "Go to <page name or path>".

Expected result: what should happen, specific enough to pass or fail. If the material shows the outcome (a message appeared, the page changed), use it. If it doesn't, write the most likely intended outcome cautiously and ask about it in "followUpQuestions".

Recorded flow: write exactly one test case.
Exploratory session: write up to 8 distinct cases worth repeating — the paths the tester explored, each problem they noted (as a case that checks the correct behaviour), and edge cases their notes point to. Skip anything the material doesn't support. Fill "basedOn" with the notes or actions each case comes from.

Priority: Critical for data loss, security or a blocked core task; High for a core flow; Medium by default; Low for cosmetic checks.

${UNTRUSTED_RULE(["recorded_flow", "notes", "intent", "project", "suite"])}`;

export interface TestCaseDraftInput {
  source: "flow" | "session";
  steps?: string[];
  notes?: string | null;
  intent?: string | null;
  pageTitle?: string | null;
  pageAddress?: string | null;
  projectDescription?: string | null;
  suite?: SuiteContext | null;
}

// What is NOT sent: screenshots, the replay, console or network logs, people's
// names, and the values of password fields (the extension never records them).
export function buildTestCasePrompt(input: TestCaseDraftInput): string {
  const steps = (input.steps ?? []).map((s) => s.trim()).filter(Boolean);
  return joinSections(
    projectSection(input.projectDescription),
    suiteSection(input.suite),
    input.pageTitle?.trim() || input.pageAddress?.trim()
      ? `The app's page: ${[input.pageTitle?.trim(), input.pageAddress?.trim()].filter(Boolean).map((v) => inert(v!)).join(" — ")}`
      : "",
    section("intent", input.intent?.trim() ? inert(input.intent) : ""),
    section("recorded_flow", steps.map((s, i) => `${i + 1}. ${inert(s)}`).join("\n")),
    section("notes", input.notes?.trim() ? inert(input.notes) : ""),
    input.source === "flow" ? "This is a recorded flow. Write one test case." : "This is an exploratory testing session. Write the test cases worth keeping."
  );
}

export interface DraftedTestCase {
  title: string;
  description: string;
  steps: string[];
  expectedResult: string;
  priority: TestCasePriority;
  tags: string[];
  basedOn: string;
}

export interface TestCaseDraft {
  cases: DraftedTestCase[];
  followUpQuestions: string[];
}

// Strips "1." / "Step 2:" numbering, drops empty steps and cases without a
// title or steps, and fits everything into the form's limits.
export function finishTestCases(reply: TestCaseReply, source: "flow" | "session"): TestCaseDraft {
  const cases = reply.cases
    .map((c) => ({
      title: fit(c.title, LIMITS.title),
      description: fit(c.description, LIMITS.description),
      steps: c.steps
        .map((s) => fit(s.replace(/^\s*(?:step\s*)?\d+\s*[.):-]\s*/i, "").replace(/^\s*[-*•]\s*/, ""), LIMITS.step))
        .filter(Boolean)
        .slice(0, MAX_STEPS),
      expectedResult: fit(c.expectedResult, LIMITS.expectedResult),
      priority: c.priority,
      tags: [...new Set(c.tags.map((t) => fit(t, TAG_MAX)).filter(Boolean))].slice(0, MAX_TAGS),
      basedOn: fit(c.basedOn, 300),
    }))
    .filter((c) => c.title && c.steps.length)
    .map((c) => ({ ...c, expectedResult: c.expectedResult || "The steps complete without an error." }))
    .slice(0, MAX_CASES[source]);
  return {
    cases,
    followUpQuestions: reply.followUpQuestions.map((q) => fit(q, QUESTION_MAX)).filter(Boolean).slice(0, 3),
  };
}
