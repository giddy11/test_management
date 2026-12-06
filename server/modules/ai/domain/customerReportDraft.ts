// modules/ai/domain/customerReportDraft.ts
// The AI helper for customers reporting from the ServiceDesk4u browser
// extension without an account (feature: customer_report_draft). A customer of
// one of the organisation's products describes a bug, an idea or a complaint in
// their own words; the model writes it up clearly for the product team, and
// asks what's missing.
//
// The result fills the public ticket form's two fields, Title and Description,
// so the structure (what happened, steps, expected) becomes headed plain-text
// sections inside the Description.
//
// The model sees only what the customer gave (their words, earlier answers,
// screenshots, the page's address and errors) and the project's description.
// Never the team's tickets, people or anything else in the organisation: the
// person asking is outside it.
import { z } from "zod";
import { fit, looseList, looseText } from "./lenient";
import { inert, joinSections, section } from "./prompt";
import { ANSWERS_RULE, answersSection, currentFormSection, NO_DEVTOOLS_RULE, projectSection, UNTRUSTED_RULE, type FollowUpAnswer } from "./draftContext";

export const CUSTOMER_REPORT_TYPES = ["bug", "feature_request", "complaint"] as const;
export type CustomerReportType = (typeof CUSTOMER_REPORT_TYPES)[number];

// The public ticket form's own limits (modules/feedback/validators).
const LIMITS = { title: 200, description: 4000 };
const MAX_QUESTIONS = 3;
const LOG_MAX = 2500;
const PAGE_MAX = 500;

export const customerReportReplySchema = z.object({
  title: looseText.refine((s) => s.trim().length > 0, "the title was empty"),
  description: looseText.refine((s) => s.trim().length > 0, "the description was empty"),
  followUpQuestions: looseList(looseText),
});
export type CustomerReportReply = z.infer<typeof customerReportReplySchema>;

const str = (description: string) => ({ type: "string", description });

export const customerReportJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["title", "description", "followUpQuestions"],
  properties: {
    title: str("A clear one-line summary, under 100 characters."),
    description: str("The report as plain text with short headed sections, written in the customer's voice. No Markdown."),
    followUpQuestions: {
      type: "array",
      maxItems: MAX_QUESTIONS,
      description: "Up to 3 short questions about what's missing for the team to act on it. Empty list if it's clear.",
      items: { type: "string" },
    },
  },
} as const;

const SECTIONS: Record<CustomerReportType, string> = {
  bug: `Sections, each a heading on its own line followed by its text, leaving out any you can't write honestly:
What happened
Steps to reproduce (a short numbered list)
What I expected
Where (the page, and the browser errors that matter, in a sentence or two)`,
  feature_request: `Sections, each a heading on its own line followed by its text, leaving out any you can't write honestly:
What I'd like
Why it would help
How it might work`,
  complaint: `Sections, each a heading on its own line followed by its text, leaving out any you can't write honestly:
What happened
How it affected me
What I'd like done`,
};

const NOUN: Record<CustomerReportType, string> = {
  bug: "bug report",
  feature_request: "feature request",
  complaint: "complaint",
};

export function customerReportSystemPrompt(type: CustomerReportType): string {
  return `You help a customer of a software product write a clear ${NOUN[type]} to the product's team. The customer isn't technical and isn't part of the team; they use the product.

They will review and edit what you write and send it under their own name, so write as they would: first person, plain, polite and specific. Never mention that it was written by AI.

Refine, don't invent. Use only what the customer told you (in <user_words>, <current_form> and <answers>), what their screenshots show, and the page and errors in <page> and <browser_log>. Don't invent steps, numbers, account details, error messages or how the product works inside. Where something important is missing, leave it out and ask about it in "followUpQuestions" instead: at most ${MAX_QUESTIONS} short, friendly questions a non-technical person can answer, most important first. Don't ask about things already answered.

${SECTIONS[type]}

The browser log in <browser_log> is technical background for the team: mention only the errors that clearly relate to the problem, briefly, and never paste the whole log.

${NO_DEVTOOLS_RULE}

Keep the description under about 2,000 characters. Write plain text, shown exactly as typed: no Markdown (no #, ** or links); short \"- \" or numbered lists are fine.

If <current_form> has content, the customer already wrote part of it: keep its facts and meaning, improve the wording, and organise it into the sections.

Never include passwords, card numbers or other secrets, even if they appear in what you were given.

${ANSWERS_RULE}

${UNTRUSTED_RULE(["user_words", "current_form", "answers", "project", "page", "browser_log"])}`;
}

export interface CustomerReportInput {
  type: CustomerReportType;
  roughDescription?: string | null;
  form: { title?: string | null; description?: string | null };
  answers?: FollowUpAnswer[];
  projectDescription?: string | null;
  pageUrl?: string | null;
  browserLog?: string | null;
  screenshots: number;
}

export function buildCustomerReportPrompt(input: CustomerReportInput): string {
  return joinSections(
    projectSection(input.projectDescription),
    section("user_words", input.roughDescription?.trim() ? inert(input.roughDescription) : ""),
    currentFormSection([
      ["Title", input.form.title],
      ["Description", input.form.description],
    ]),
    answersSection(input.answers),
    section("page", input.pageUrl?.trim() ? inert(fit(input.pageUrl, PAGE_MAX)) : ""),
    section("browser_log", input.browserLog?.trim() ? inert(fit(input.browserLog, LOG_MAX)) : ""),
    input.screenshots ? `The customer attached ${input.screenshots} screenshot${input.screenshots === 1 ? "" : "s"} of the page.` : "",
    `Write the ${NOUN[input.type]}.`
  );
}

export interface CustomerReportDraft {
  title: string;
  description: string;
  followUpQuestions: string[];
}

export function finishCustomerReport(reply: CustomerReportReply): CustomerReportDraft {
  return {
    title: fit(reply.title.replace(/\s+/g, " ").trim(), LIMITS.title),
    description: fit(reply.description.trim(), LIMITS.description),
    followUpQuestions: reply.followUpQuestions
      .map((q) => q.trim())
      .filter(Boolean)
      .slice(0, MAX_QUESTIONS)
      .map((q) => fit(q, 200)),
  };
}
