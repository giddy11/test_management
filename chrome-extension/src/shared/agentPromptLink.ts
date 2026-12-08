// src/shared/agentPromptLink.ts
// "Open in VS Code" for an agent prompt (FR-20261208-422): the prompt goes on
// the clipboard and, when it fits in a link, a vscode:// link hands it to the
// ServiceDesk4u VS Code extension, which opens it and offers to send it to the
// editor's chat. Without that extension, VS Code says it can't handle the link
// and the prompt is still on the clipboard.
import { vscodePromptLink, type PromptKind } from "../../../client/src/lib/agentPrompt";
import { h } from "./dom";

/** What happened, for the caller's own toast. */
export async function openPromptInVsCode(prompt: string, kind: PromptKind): Promise<"opened" | "copied" | "failed"> {
  const copied = await navigator.clipboard.writeText(prompt).then(
    () => true,
    () => false
  );
  const link = vscodePromptLink(prompt, kind);
  if (!link) return copied ? "copied" : "failed";
  h("a", { href: link }).click();
  return "opened";
}

export const VSCODE_MESSAGES = {
  opened: "Opening in VS Code (also copied)",
  copied: "Too long to open in VS Code: copied, paste it into your agent",
  failed: "The browser blocked the clipboard",
} as const;
