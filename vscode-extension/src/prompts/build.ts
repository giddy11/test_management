// src/prompts/build.ts — turns a category's template, the developer's inputs and
// the workspace context they chose into one prompt. Everything is local:
// nothing here calls an AI or the network.
//
// Layout of every prompt: title, Objective, Context (task details, then the
// chosen workspace context, then facts from a bug report or analysis),
// Instructions, Constraints, Deliverables.
import * as path from "node:path";
import { isSecretFile } from "../agent/tools";
import { clip, code, fence, fileRef, lines, plural, trimmed } from "./format";
import type { BuildContext, CategoryDef, Item, Values } from "./template";
import { CATEGORIES } from "./templates";
import type { CodeSnippet, PromptRequest, PromptResult, RuleId, WorkspaceFacts } from "./types";

const MAX_FIELD_CHARS = 20_000;
const MAX_DIAGNOSTICS = 15;
const MAX_RELATED = 25;

const isSecretPath = (p: string) => isSecretFile(path.basename(p.replace(/\\/g, "/")));

// A target like "server/modules/auth" reads as a path; a phrase like "how an
// order is fulfilled" doesn't, and isn't put in backticks.
const looksLikePath = (s: string) => /^[\w@./\\-]+$/.test(s);

function selectionOf(req: PromptRequest, warnings: string[]): CodeSnippet | null {
  const s = req.facts.selection;
  if (!req.choices.selection || !s) return null;
  if (isSecretPath(s.path)) {
    warnings.push(`Left out the selected code: ${s.path} looks like a file with secrets.`);
    return null;
  }
  return s;
}

function relatedOf(req: PromptRequest, warnings: string[]): string[] {
  if (!req.choices.relatedFiles) return [];
  const out: string[] = [];
  for (const p of req.relatedFiles) {
    if (isSecretPath(p)) warnings.push(`Left out ${p}: it looks like a file with secrets.`);
    else if (!out.includes(p)) out.push(p);
  }
  if (out.length > MAX_RELATED) warnings.push(`Listed the first ${MAX_RELATED} of ${out.length} related files.`);
  return out.slice(0, MAX_RELATED);
}

function activeOf(req: PromptRequest, warnings: string[]): WorkspaceFacts["activeFile"] {
  const a = req.facts.activeFile;
  if (!req.choices.activeFile || !a) return null;
  if (isSecretPath(a.path)) {
    warnings.push(`Left out the active file: ${a.path} looks like a file with secrets.`);
    return null;
  }
  return a;
}

// What the task is about, in words for the prompt: the target the developer
// named, else the selected code's file, else the active or only related file.
function focusOf(def: CategoryDef, v: Values, selection: CodeSnippet | null, active: WorkspaceFacts["activeFile"], related: string[]): string | null {
  const named = trimmed(v.area) || trimmed(v.target) || trimmed(v.module);
  if (named) return looksLikePath(named) ? code(named) : named;
  if (selection) return `${code(selection.path)} (lines ${selection.startLine}–${selection.endLine})`;
  if (active) return code(active.path);
  if (related.length === 1) return code(related[0]);
  return null;
}

export function renderFields(def: CategoryDef, v: Values): string[] {
  const out: string[] = [];
  for (const f of def.fields) {
    const raw = trimmed(v[f.id]);
    if (!raw) continue;
    if (f.kind === "select") {
      // The first option is the default, and the objective already says so.
      if (raw === f.options?.[0]?.value) continue;
      out.push(`**${f.label}:** ${f.options?.find((o) => o.value === raw)?.label ?? raw}`);
      continue;
    }
    const value = clip(raw, MAX_FIELD_CHARS).text;
    if (f.kind === "code") out.push(`**${f.label}**\n\n${fence(value)}`);
    else if (f.list && lines(value).length > 1) out.push(`**${f.label}**\n\n${lines(value).map((l, i) => (f.list === "numbered" ? `${i + 1}. ${l}` : `- ${l}`)).join("\n")}`);
    else if (value.includes("\n") || value.length > 90) out.push(`**${f.label}**\n\n${value}`);
    else out.push(`**${f.label}:** ${value}`);
  }
  return out;
}

function workspaceBlocks(req: PromptRequest, selection: CodeSnippet | null, active: WorkspaceFacts["activeFile"], related: string[], warnings: string[]): string[] {
  const out: string[] = [];
  const ref = (p: string) => fileRef(p, req.agent);

  if (selection) {
    const where = `${code(selection.path)}, lines ${selection.startLine}–${selection.endLine}`;
    if (selection.truncated) warnings.push(`The selected code in ${selection.path} was cut to keep the prompt short.`);
    out.push(`### Selected code\n\n${where}${selection.truncated ? " (cut: only the start is shown)" : ""}\n\n${fence(selection.text, selection.language)}`);
  }

  const files: string[] = [];
  if (active) files.push(`- Active file: ${ref(active.path)}${active.language ? ` (${active.language})` : ""}`);
  const others = related.filter((p) => p !== active?.path);
  if (others.length) files.push(`- Related files:\n${others.map((p) => `  - ${ref(p)}`).join("\n")}`);
  if (files.length) out.push(`### Files\n\n${files.join("\n")}`);

  if (req.choices.diagnostics && req.facts.diagnostics.length) {
    const items = req.facts.diagnostics.filter((d) => !isSecretPath(d.path)).slice(0, MAX_DIAGNOSTICS);
    if (items.length) {
      const more = req.facts.diagnostics.length - items.length;
      out.push(
        `### Problems VS Code reports\n\n${items.map((d) => `- ${code(d.path)}:${d.line} (${d.severity}${d.source ? `, ${d.source}` : ""}): ${d.message.replace(/\s+/g, " ").trim()}`).join("\n")}${more > 0 ? `\n- … and ${plural(more, "more problem")}` : ""}`
      );
    }
  }

  const project: string[] = [];
  const st = req.facts.stack;
  if (req.choices.stack && st) {
    if (st.stack.length) project.push(`- Tech stack:\n${st.stack.map((s) => `  - ${s}`).join("\n")}`);
    if (st.commands.length) project.push(`- Commands:\n${st.commands.map((c) => `  - \`${c.command}\` in ${c.where} (${c.purpose})`).join("\n")}`);
  }
  if (req.choices.patterns && st) {
    if (st.layout.length) project.push(`- Structure and patterns:\n${st.layout.map((s) => `  - ${s}`).join("\n")}`);
    if (st.guidance.length) project.push(`- Project guidance, read it first: ${st.guidance.map((g) => code(g)).join(", ")}`);
  }
  if (project.length) out.push(`### Project\n\n${project.join("\n")}`);
  return out;
}

// The items for this level of detail.
function forLevel(items: Item[], level: PromptRequest["detail"]): Item[] {
  return items
    .filter((i) => level === "thorough" || !i.only)
    .map((i) => (level === "concise" && i.short ? { ...i, text: i.short } : i));
}

const numbered = (items: Item[]) => items.map((i, n) => `${n + 1}. ${i.text}`).join("\n");
const bullets = (items: Item[]) => items.map((i) => `- ${i.text}`).join("\n");

// Names of required inputs that are still empty. Selected code or an attached
// file can stand in for a target.
export function missingInputs(category: PromptRequest["category"], values: Values, hasCode: boolean): string[] {
  const def = CATEGORIES[category];
  if (def.needs) return def.needs(values, hasCode);
  return def.fields.filter((f) => f.required && !trimmed(values[f.id]) && !(f.required === "unless-code" && hasCode)).map((f) => f.label);
}

// Whether the request carries code (selected or attached) that can stand in for a target.
export function hasCodeContext(req: Pick<PromptRequest, "choices" | "facts" | "relatedFiles">): boolean {
  const sel = req.choices.selection && req.facts.selection && !isSecretPath(req.facts.selection.path);
  const active = req.choices.activeFile && req.facts.activeFile && !isSecretPath(req.facts.activeFile.path);
  const related = req.choices.relatedFiles && req.relatedFiles.some((p) => !isSecretPath(p));
  return Boolean(sel || active || related);
}

export function buildPrompt(req: PromptRequest): PromptResult {
  const def = CATEGORIES[req.category];
  const warnings: string[] = [];
  const v = req.values;
  const selection = selectionOf(req, warnings);
  const active = activeOf(req, warnings);
  const related = relatedOf(req, warnings);
  const c: BuildContext = {
    agent: req.agent,
    detail: req.detail,
    focus: focusOf(def, v, selection, active, related),
    commands: req.choices.stack ? (req.facts.stack?.commands ?? []) : [],
    hasCode: Boolean(selection || active || related.length),
  };

  const context: string[] = [];
  if (req.agent === "chatgpt") {
    context.push("> You can't see my repository. Work from what is written here. If you need another file, ask me and I'll paste it. Show every change as complete code with its file path.");
  }
  const details = renderFields(def, v);
  if (details.length) context.push(`### Task details\n\n${details.join("\n\n")}`);
  context.push(...workspaceBlocks(req, selection, active, related, warnings));
  for (const x of req.extras) {
    if (trimmed(x.body)) context.push(`### ${x.heading}\n\n${trimmed(x.body)}`);
  }

  const instructions = forLevel(def.instructions(v, c), req.detail);
  const constraints = forLevel(def.constraints(v, c), req.detail);
  const deliverables = forLevel(def.deliverables(v, c), req.detail);

  const parts = [`# ${def.title(v)}`, `## Objective\n\n${def.objective(v, c)}`];
  if (context.length) parts.push(`## Context\n\n${context.join("\n\n")}`);
  parts.push(`## Instructions\n\n${numbered(instructions)}`, `## Constraints\n\n${bullets(constraints)}`, `## Deliverables\n\n${bullets(deliverables)}`);

  const rules = [...new Set([...instructions, ...constraints, ...deliverables].map((i) => i.rule).filter((r): r is RuleId => Boolean(r)))];
  return { text: `${parts.join("\n\n")}\n`, rules, warnings };
}
