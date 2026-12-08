// src/prompts/promptUri.ts — reading a "send to agent" link from ServiceDesk4u
// (FR-20261208-422): the web app's and the Chrome extension's Prompt Studio open
//   vscode://ServiceDeck4u.servicedesk4u-vscode/prompt?kind=<kind>&b64=<prompt>
// with the prompt base64url-encoded (UTF-8). Built by vscodePromptLink in
// client/src/lib/agentPrompt.ts.
//
// No VS Code imports, so it is tested with plain strings. Any web page can open
// such a link, so the text is only ever shown to the developer, who decides
// whether to send it on: nothing here (or in the handler) runs or sends it.

export interface PromptLink {
  text: string;
  kind: string | null; // "console_error", "review_fix"… (for the title only)
}

// Longer than any link the web app makes (32,000 characters of base64).
export const MAX_PROMPT_CHARS = 40_000;

const KINDS = new Set([
  "console_error",
  "failed_request",
  "responsive_layout",
  "css_conflict",
  "broken_interaction",
  "performance",
  "regression_test",
  "review_fix",
]);

/** The prompt in a link's path and query, or null when it isn't one of ours. */
export function parsePromptUri(path: string, query: string): PromptLink | null {
  if (path.replace(/\/+$/, "") !== "/prompt") return null;
  const params = new URLSearchParams(query);
  const b64 = params.get("b64");
  if (!b64 || !/^[A-Za-z0-9_-]+={0,2}$/.test(b64)) return null;
  const text = Buffer.from(b64, "base64url")
    .toString("utf8")
    // Control characters other than tab and newlines have no place in a prompt.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!text || text.includes("�") || text.length > MAX_PROMPT_CHARS) return null;
  const kind = params.get("kind");
  return { text, kind: kind && KINDS.has(kind) ? kind : null };
}

/** "Fix bug: TypeError…" — the prompt's first heading, for the notification. */
export function promptTitle(link: PromptLink): string {
  const heading = link.text.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? "Agent prompt";
  return heading.length > 80 ? `${heading.slice(0, 79)}…` : heading;
}
