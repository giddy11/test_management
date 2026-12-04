// src/agent/repair.ts
// A last resort for a guide the API keeps refusing. The AI has already been
// shown the problems and given a few tries; if some are still left, a draft
// with a few parts removed or shortened is worth far more than losing the
// whole run. Each fix is reported, so the person knows what to check.
//
// Problems arrive as {path, message}, the path being where zod found it in the
// guide's content ("sections.2.checks.0.persona"). What is done about one:
//   - too long (string or list): cut to the limit
//   - an optional field (persona, expected, sourceRef…): dropped
//   - anything else inside a numbered item: that item (step line, step,
//     section, link, …) is removed
// Removing something can leave its parent too small ("a section needs at
// least one step"); the next round finds that and removes the parent.
export interface Issue {
  path: string;
  message: string;
}

export interface Repaired {
  content: unknown;
  fixes: string[];
  changed: boolean;
}

// Fields the guide can do without.
const OPTIONAL_FIELDS = new Set([
  "id",
  "persona",
  "expected",
  "context",
  "sourceRef",
  "sourceRefs",
  "intro",
  "estimatedMinutes",
  "resetInstructions",
  "login",
  "password",
  "role",
  "purpose",
  "feature",
]);

type Seg = string | number;
type Action =
  | { kind: "delete-key"; at: Seg[]; message: string }
  | { kind: "truncate"; at: Seg[]; max: number; message: string }
  | { kind: "slice"; at: Seg[]; max: number; message: string }
  | { kind: "remove-item"; at: Seg[]; message: string };

const segments = (path: string): Seg[] => path.split(".").filter(Boolean).map((s) => (/^\d+$/.test(s) ? Number(s) : s));

function get(root: unknown, at: Seg[]): unknown {
  let cur: unknown = root;
  for (const s of at) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string | number, unknown>)[s];
  }
  return cur;
}

// "Section 3, step 1, line 2: Do the thing…" for the report.
function label(root: unknown, at: Seg[]): string {
  const parts: string[] = [];
  const nouns: Record<string, string> = {
    sections: "section",
    checks: "step",
    items: "line",
    links: "link",
    preconditions: "precondition",
    warnings: "warning",
    personas: "account",
    suspectedIssues: "suspected issue",
    knownBehaviours: "known behaviour",
    reportChecklist: "checklist line",
  };
  for (let i = 0; i < at.length; i++) {
    const s = at[i];
    if (typeof s === "number" && typeof at[i - 1] === "string") parts.push(`${nouns[at[i - 1] as string] ?? "item"} ${s + 1}`);
  }
  const node = get(root, at) as Record<string, unknown> | string | undefined;
  const name =
    typeof node === "string"
      ? node
      : node && typeof node === "object"
        ? String(node.title ?? node.action ?? node.name ?? node.label ?? "")
        : "";
  const where = parts.length ? parts.join(", ") : at.join(".");
  return name ? `${where} ("${name.slice(0, 50)}")` : where;
}

function plan(content: unknown, issues: Issue[]): Action[] {
  const seen = new Set<string>();
  const actions: Action[] = [];
  for (const issue of issues) {
    const path = issue.path.replace(/^body\./, "").replace(/^content\./, "");
    if (seen.has(path)) continue;
    seen.add(path);
    const at = segments(path);
    if (!at.length) continue;
    const value = get(content, at);
    const message = issue.message;

    const chars = /at most (\d+) character/i.exec(message);
    const items = /at most (\d+) element/i.exec(message);
    if (chars && typeof value === "string") {
      actions.push({ kind: "truncate", at, max: Number(chars[1]), message });
    } else if (items && Array.isArray(value)) {
      actions.push({ kind: "slice", at, max: Number(items[1]), message });
    } else if (typeof at[at.length - 1] === "string" && OPTIONAL_FIELDS.has(at[at.length - 1] as string)) {
      actions.push({ kind: "delete-key", at, message });
    } else {
      // The deepest numbered item on the path: remove it whole.
      let last = -1;
      for (let i = at.length - 1; i >= 0; i--) {
        if (typeof at[i] === "number") {
          last = i;
          break;
        }
      }
      if (last >= 0) actions.push({ kind: "remove-item", at: at.slice(0, last + 1), message });
    }
  }
  return actions;
}

// Highest indices first, so removing one item doesn't shift the others.
function byDepthAndIndexDescending(a: Action, b: Action): number {
  const n = Math.min(a.at.length, b.at.length);
  for (let i = 0; i < n; i++) {
    const x = a.at[i];
    const y = b.at[i];
    if (x === y) continue;
    if (typeof x === "number" && typeof y === "number") return y - x;
    return String(y).localeCompare(String(x));
  }
  return b.at.length - a.at.length;
}

export function repairContent(content: unknown, issues: Issue[]): Repaired {
  const copy = JSON.parse(JSON.stringify(content)) as unknown;
  const original = content; // labels are read from the guide as it was refused
  const fixes: string[] = [];
  const removed: Seg[][] = [];
  const inside = (at: Seg[], prefix: Seg[]) => prefix.length <= at.length && prefix.every((s, i) => at[i] === s);

  for (const a of plan(content, issues).sort(byDepthAndIndexDescending)) {
    if (removed.some((r) => inside(a.at, r))) continue; // its item is already gone
    const parentPath = a.at.slice(0, -1);
    const key = a.at[a.at.length - 1];
    const parent = get(copy, parentPath) as Record<string | number, unknown> | unknown[] | undefined;
    if (parent === undefined || parent === null || typeof parent !== "object") continue;

    switch (a.kind) {
      case "truncate": {
        const text = (parent as Record<string | number, unknown>)[key];
        if (typeof text === "string") (parent as Record<string | number, unknown>)[key] = text.slice(0, a.max).trim();
        fixes.push(`Shortened ${label(original, a.at)} to ${a.max} characters.`);
        break;
      }
      case "slice": {
        const list = (parent as Record<string | number, unknown>)[key];
        if (Array.isArray(list)) (parent as Record<string | number, unknown>)[key] = list.slice(0, a.max);
        fixes.push(`Kept only the first ${a.max} of ${label(original, a.at)}.`);
        break;
      }
      case "delete-key":
        delete (parent as Record<string | number, unknown>)[key];
        fixes.push(`Dropped ${String(key)} on ${label(original, parentPath)}: ${a.message}`);
        break;
      case "remove-item":
        if (Array.isArray(parent) && typeof key === "number") {
          parent.splice(key, 1);
          removed.push(a.at);
          fixes.push(`Removed ${label(original, a.at)}: ${a.message}`);
        }
        break;
    }
  }
  return { content: copy, fixes, changed: fixes.length > 0 };
}
