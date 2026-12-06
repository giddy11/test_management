// src/prompts/types.ts — shared types for the prompt generator.
// Nothing in src/prompts imports "vscode": the whole generator (templates,
// assembly, workspace facts, the session) runs under plain Node, so it is
// unit-tested without an editor, and the view is a thin adapter on top.

export type CategoryId =
  | "bug_fix"
  | "new_feature"
  | "refactor"
  | "code_review"
  | "performance"
  | "testing"
  | "documentation"
  | "explain"
  | "database"
  | "custom";

// Which tool the prompt is for. It only changes how files are referenced and a
// few lines about what the tool can do (ChatGPT can't see the repository).
export type AgentId = "generic" | "claude_code" | "cursor" | "copilot" | "windsurf" | "chatgpt";
export type DetailLevel = "concise" | "standard" | "thorough";

// The baseline every prompt carries, in each category's own words.
export type RuleId =
  | "understand" // understand the codebase before changing it
  | "identify" // relevant modules, files, dependencies
  | "conventions" // follow the project's architecture, style, naming
  | "minimal" // no unnecessary rewrites or unrelated changes
  | "rootCause" // the cause, not a superficial fix
  | "edgeCases" // edge cases and side effects
  | "reuse" // reuse existing services, utilities, patterns
  | "implement" // do the work, don't just describe it
  | "tests" // add or update tests
  | "runTests" // run them and report
  | "filesChanged" // say what changed and why
  | "assumptions"; // assumptions, limits, open issues

export const RULE_IDS: RuleId[] = ["understand", "identify", "conventions", "minimal", "rootCause", "edgeCases", "reuse", "implement", "tests", "runTests", "filesChanged", "assumptions"];

export interface FieldOption {
  value: string;
  label: string;
}

export interface FieldDef {
  id: string;
  label: string;
  kind: "text" | "area" | "code" | "select";
  placeholder?: string;
  // true: must be filled. "unless-code": may stay empty when code is selected
  // or a file is attached (the code itself says what the task is about).
  required?: boolean | "unless-code";
  options?: FieldOption[]; // for "select"; the first is the default
  rows?: number;
  // A multi-line value shown as a list in the prompt.
  list?: "numbered" | "bullets";
}

// What the view needs to know about a category.
export interface CategoryInfo {
  id: CategoryId;
  label: string;
  description: string;
  icon: string;
  fields: FieldDef[];
}

// ── Workspace facts ──────────────────────────────────────────────────────────

export interface CodeSnippet {
  path: string;
  language: string;
  startLine: number;
  endLine: number;
  text: string;
  truncated: boolean;
}

export interface DiagnosticItem {
  path: string;
  line: number;
  severity: "error" | "warning";
  message: string;
  source?: string;
}

export interface StackCommand {
  where: string; // "server/" or "the repository root"
  command: string; // "npm test"
  purpose: "test" | "lint" | "typecheck" | "build";
}

// What the folder says about itself, read from manifests. Nothing is executed.
export interface StackFacts {
  stack: string[]; // "server/ — TypeScript, Express, Jest"
  layout: string[]; // "server/ (backend)", "Feature modules: server/modules/<name>/{routes, services}"
  guidance: string[]; // CLAUDE.md, AGENTS.md, .cursorrules …
  commands: StackCommand[];
}

export interface WorkspaceFacts {
  folder: string | null;
  activeFile: { path: string; language: string } | null;
  selection: CodeSnippet | null;
  diagnostics: DiagnosticItem[];
  stack: StackFacts | null;
}

export const EMPTY_FACTS: WorkspaceFacts = { folder: null, activeFile: null, selection: null, diagnostics: [], stack: null };

// What the developer chose to put in the prompt.
export interface ContextChoices {
  activeFile: boolean;
  selection: boolean;
  relatedFiles: boolean;
  diagnostics: boolean;
  stack: boolean;
  patterns: boolean;
}

export const DEFAULT_CHOICES: ContextChoices = { activeFile: false, selection: true, relatedFiles: true, diagnostics: false, stack: true, patterns: true };

// Facts from somewhere else (a bug report, an analysis) shown as their own
// section of the prompt's context.
export interface Extra {
  heading: string;
  body: string;
}

// Where a prompt is started from: a bug report, a feature request, …
export interface PromptSource {
  label: string; // "BF-014"
  category: CategoryId;
  values: Record<string, string>;
  extras: Extra[];
  relatedFiles: string[]; // paths in the repository
  // Said to the person in the view, never put in the prompt: "No investigation
  // yet", "Couldn't load the earlier findings".
  notes?: string[];
}

export interface PromptRequest {
  category: CategoryId;
  values: Record<string, string>;
  agent: AgentId;
  detail: DetailLevel;
  choices: ContextChoices;
  facts: WorkspaceFacts;
  relatedFiles: string[];
  extras: Extra[];
}

export interface PromptResult {
  text: string;
  rules: RuleId[]; // the baseline rules the prompt carries
  warnings: string[]; // things left out on purpose
}
