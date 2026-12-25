// modules/ai/domain/prompt.ts
// Prompt-building helpers shared by every feature.
//
// User-authored text (case steps, bug notes, suite descriptions) is MATERIAL,
// not instructions: each source is wrapped in an XML-style tag and the system
// prompt tells the model to ignore any instructions inside. inert() stops that
// text from closing or opening one of our tags itself.

// Every tag any feature prompt uses. Add a feature's tags here.
export const PROMPT_TAGS = [
  "intent",
  "user_words",
  "current_form",
  "answers",
  "project",
  "suite",
  "similar_bugs",
  "similar_requests",
  "current_draft",
  "existing_cases",
  "notes",
  "test_case",
  "run_result",
  "not_visible_to_you",
  // IT requests
  "catalog",
  "request",
  "past_requests",
  // Testing-guide agent
  "repository",
  "history",
  "guide_so_far",
  "changed_files",
  "current_guide",
  "inventory",
  "coverage",
  "personas",
  "review",
  // Bug report screenshots
  "screenshots",
  // Guides from a spec, release readiness
  "spec",
  "readiness",
  // Bug agent (VS Code extension)
  "bug",
  "developer_instructions",
  "test_runners",
  "previous_report",
  // Feature agent (VS Code extension)
  "feature_request",
  "other_requests",
  // Ticket agent (VS Code extension)
  "ticket",
  "known_tickets",
  // AI chat (VS Code extension)
  "conversation",
  "editor",
  "developer_message",
  // Attachments the agents can open (bugs, feature requests, tickets)
  "attachments",
  // Test cases from the Chrome extension (a recorded flow, a testing session)
  "recorded_flow",
  // Running a test case in the browser (the page as the agent sees it)
  "page",
  // A customer's report from the browser extension: the page's errors
  "browser_log",
  // "Explain this failure" in the web app's request inspector
  "failed_request",
  "console_errors",
  "network",
  "tester_steps",
  // "Explain" on a console error (the AI error detective)
  "console_error",
  "likely_request",
  // A visual bug from the browser extension: page, viewport, marked areas
  "visual_evidence",
  // A user flow from a flow video's transcript
  "video",
  "transcript",
  // ...and the clicks recorded beside it (the extension's click screenshots)
  "clicks",
  // What's-new updates suggested from the app's latest changes
  "recent_changes",
  "already_announced",
] as const;

const TAG_PATTERN = new RegExp(`<\\/?(${PROMPT_TAGS.join("|")})\\b`, "gi");

// "<notes>" in user text becomes "‹notes>", which no longer reads as a tag.
export function inert(text: string): string {
  return String(text ?? "").replace(TAG_PATTERN, (m) => `‹${m.slice(1)}`);
}

// A tagged section, or "" when there's nothing to put in it.
export function section(tag: (typeof PROMPT_TAGS)[number], body: string | null | undefined): string {
  const text = (body ?? "").trim();
  return text ? `<${tag}>\n${text}\n</${tag}>` : "";
}

export function joinSections(...parts: string[]): string {
  return parts.filter(Boolean).join("\n\n");
}
