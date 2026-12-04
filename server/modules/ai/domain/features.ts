// modules/ai/domain/features.ts
// THE list of AI features. A feature's id is its key in the usage log, the
// per-feature model map (ai_credentials.feature_models) and the credit price
// list. The client mirrors this tuple in client/src/types/ai.types.ts — keep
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
] as const;
export type AiFeature = (typeof AI_FEATURES)[number];

export function isAiFeature(value: unknown): value is AiFeature {
  return typeof value === "string" && (AI_FEATURES as readonly string[]).includes(value);
}
