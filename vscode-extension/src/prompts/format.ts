// src/prompts/format.ts — small text helpers for assembling prompts.
import type { AgentId } from "./types";

// A code fence long enough that nothing inside can close it early.
export function fence(text: string, language = ""): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const ticks = "`".repeat(Math.max(3, longest + 1));
  return `${ticks}${language}\n${text.replace(/\s+$/, "")}\n${ticks}`;
}

// How each tool refers to a file, so that it attaches it. Paths with spaces
// can't be written that way, and ChatGPT can't open files at all.
export function fileRef(path: string, agent: AgentId): string {
  if (/\s/.test(path)) return `\`${path}\``;
  switch (agent) {
    case "claude_code":
    case "cursor":
    case "windsurf":
      return `@${path}`;
    case "copilot":
      return `#file:${path}`;
    default:
      return `\`${path}\``;
  }
}

export const code = (s: string) => `\`${s.replace(/`/g, "'")}\``;

export function clip(text: string, max: number): { text: string; truncated: boolean } {
  return text.length > max ? { text: `${text.slice(0, max)}\n… (cut: ${text.length - max} more characters)`, truncated: true } : { text, truncated: false };
}

// Rough size of a prompt in tokens: good enough to tell "short" from "long".
export const estimateTokens = (s: string) => Math.ceil(s.length / 4);

export const trimmed = (s: string | undefined) => (s ?? "").replace(/\r\n/g, "\n").trim();

export const lines = (s: string) =>
  trimmed(s)
    .split("\n")
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
