// modules/ai/domain/features.ts
// THE list of AI features. A feature's id is its key in the usage log, the
// per-feature model map (ai_credentials.feature_models). The client mirrors
// this tuple in client/src/types/ai.types.ts — keep
// the two in step.
export const AI_FEATURES = [
  "bug_report_draft",
  "feature_request_draft",
  // IT requests (modules/serviceDesk): suggest the catalog item and fill its
  // form from a description; an advisory triage for approvers and IT.
  "service_request_intake",
  "service_request_triage",
  // Testing guides (modules/testGuide): one step of the agent that reads a
  // codebase from the ServiceDesk4u VS Code extension and writes a guide. A guide
  // takes many steps, and each step is one request.
  "test_guide_agent",
  // A whole testing guide from a written spec (PRD) and design screenshots,
  // in the web app — for people who don't open the code.
  "test_guide_from_spec",
  // "Ready to ship?" — a verdict and risks from the project's guide results.
  "release_readiness",
  // Bug reports in the VS Code extension: one step of the agent that
  // investigates a bug in the developer's code, runs its tests, writes a
  // regression test and proposes a fix. Priced per step, like the guide agent.
  "bug_agent",
  // Feature requests in the VS Code extension: one step of the agent that
  // reads the code and rates how worth building a requested feature is, with
  // a plan. Read-only. Priced per step.
  "feature_agent",
  // Customer tickets in the VS Code extension: one step of the agent that
  // reads the code to work out what a ticket really is (a bug, how the product
  // works, a setup problem, a missing feature) and drafts the reply. Read-only.
  // Priced per step.
  "ticket_agent",
  // AI chat in the VS Code extension: one step of the agent that reads the
  // developer's code, answers questions about it and makes the changes they
  // ask for, each shown to them (a diff to approve, or applied and listed to
  // review and undo). Runs no commands or tests. Priced per step.
  "chat_agent",
  // Test cases from the Chrome extension: a flow the tester recorded, or the
  // notes and actions of an exploratory testing session.
  "test_case_draft",
  // "Run with AI" in the browser extension: one action of the agent that
  // carries out a test case in the tester's own browser tab and says whether it
  // passed. A run takes many actions, and each is one request. Priced per step.
  "browser_test_agent",
  // A customer's report from the browser extension, no account: a bug, a
  // feature request or a complaint about one of the organisation's products,
  // written up for the team. Runs on the organisation's key only.
  "customer_report_draft",
  // "Explain this failure" in the web app's request inspector: a failed
  // request from the browser log on a bug or ticket, with what it sent, the
  // answer and the errors after it; says the likely cause and where to look.
  // Also "Explain" on a console error (the AI error detective): one error and
  // its stack, with where to look taken from the stack frames only.
  "failure_explain",
  // "Generate user flow" on a flow video in the web app: the video's transcript
  // (what the presenter said while recording) turned into a clean, ordered list
  // of steps. Saved on the video.
  "flow_video_guide",
  // "AI narration" on a flow video: its (cleaned-up) transcript read aloud in another
  // voice, as an audio track that plays with the video. Needs a key for a vendor that can
  // speak (SPEECH_PROVIDERS), which is not always the key the other features use.
  "flow_video_narration",
  // The platform owner's Announcements page: the site-wide banner finished from
  // a few words, and "what's new" updates written from rough notes or suggested
  // from what changed in the app in the last 24 hours.
  "announcement_draft",
] as const;
export type AiFeature = (typeof AI_FEATURES)[number];

// Features that run on a speech model, not a chat one: they pick their key by whether the vendor
// can speak, and the model is the speech model (env.ai.speechModel), never a chat model's pin.
export const SPEECH_FEATURES: readonly AiFeature[] = ["flow_video_narration"];
export const isSpeechFeature = (f: AiFeature | undefined): boolean => f !== undefined && SPEECH_FEATURES.includes(f);

export function isAiFeature(value: unknown): value is AiFeature {
  return typeof value === "string" && (AI_FEATURES as readonly string[]).includes(value);
}
