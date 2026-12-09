// src/inspect/trace.ts
// Code-to-browser traceability (FR-20261208-424): a console error's stack
// frames as the original file:line, read from the site's own source maps, and
// a click on a frame opens that file at that line in VS Code (the ServiceDesk4u
// VS Code extension picks the folder whose git remote is one of the project's
// repositories). A frame the site publishes no map for still opens: VS Code
// then looks for the map in the developer's local build.
//
// Scripts and maps are fetched from this extension page, which can read a site
// once recording is turned on for it (that grants the extension access to the
// site). They are only read here, never sent anywhere.
import { clickOutcome, frameAddresses, isClickStep, isFailed, outcomeBadge, splitUrl, stackFrames, type BrowserLog, type ClickTrace, type LogRequest, type LogStep, type StackFrame } from "../../../client/src/lib/browserLog";
import { vscodeOpenLink, type CodeLocation, type SourceSnippet, type TraceStatus, type TracedFrame } from "../../../client/src/lib/sourceMap";
import { h } from "../shared/dom";
import { frameResolver as resolver } from "../shared/frameResolver";

const MAX_FRAMES = 8;

export interface Trace {
  frames: StackFrame[];
  traced: TracedFrame[] | null; // null while being resolved
}

// By message text: the same stack resolves once.
const traces = new Map<string, Trace>();

/** The message's frames, resolved (or being resolved: onResolved is called once they are). */
export function traceOf(message: string, page: string, onResolved: () => void): Trace | null {
  const known = traces.get(message);
  if (known) return known;
  const frames = stackFrames(message).slice(0, MAX_FRAMES);
  if (!frames.length) return null;
  const trace: Trace = { frames, traced: null };
  traces.set(message, trace);
  const addresses = frameAddresses(message, page);
  void Promise.all(frames.map((f, i) => resolver.resolve(f, addresses[i] ?? f.file))).then((traced) => {
    trace.traced = traced;
    onResolved();
  });
  return trace;
}

/** The frames as the agent prompt should show them: the original file:line where known. */
export function promptFrames(trace: Trace | null, fallback: StackFrame[]): StackFrame[] {
  if (!trace?.traced) return fallback;
  return trace.frames.map((f, i) => {
    const t = trace.traced![i];
    return t?.status === "resolved" ? { ...(t.original?.name || f.fn ? { fn: t.original?.name || f.fn } : {}), file: t.at.path, line: t.at.line, ...(t.at.column ? { col: t.at.column } : {}) } : f;
  });
}

const WHY: Record<Exclude<TraceStatus, "resolved">, string> = {
  "no-map": "The site publishes no source map for this script, so it shows as in the bundle. VS Code looks for the map in your local build.",
  unreachable: "Couldn't read the script or its source map (turn recording on for the site, or the map is on another host), so it shows as in the bundle.",
  "bad-map": "The script's source map couldn't be read, so it shows as in the bundle.",
  "not-mapped": "The source map has nothing at this position.",
  "not-a-script": "Not a script on the site (a browser extension, eval or native code).",
};

// The five lines around the frame (when the site's map carries the source), shown on hover.
function snippetBox(snippet: SourceSnippet, at: string): HTMLElement {
  const width = String(snippet.start + snippet.lines.length - 1).length;
  return h(
    "div",
    { class: "snippet", role: "tooltip" },
    h("div", { class: "muted small" }, `${at} · click to open in VS Code`),
    h(
      "pre",
      {},
      snippet.lines.map((line, i) => {
        const n = snippet.start + i;
        return h("div", { class: n === snippet.focus ? "focus" : "" }, h("span", { class: "ln" }, String(n).padStart(width)), line || " ");
      })
    )
  );
}

const where = (path: string, line: number, column?: number) => `${path}:${line}${column ? `:${column}` : ""}`;

/** The stack under a console message: each frame opens in VS Code. */
export function framesBox(trace: Trace | null, repositories: readonly string[]): HTMLElement | null {
  if (!trace) return null;
  const rows = trace.frames.map((f, i) => {
    const t = trace.traced?.[i];
    const at = t?.at ?? { path: f.file, line: f.line, ...(f.col ? { column: f.col } : {}), resolved: false };
    const fn = t?.original?.name || f.fn;
    const opens = t?.status !== "not-a-script";
    const label = [fn ? h("span", { class: "fn" }, fn) : null, h("span", { class: "at" }, where(at.path, at.line, at.column))];
    const snippet = t?.original?.snippet;
    const title = t?.status === "resolved" ? `Open in VS Code. In the bundle: ${where(f.file, f.line, f.col)}` : t ? WHY[t.status] : "Reading the source map…";
    return h(
      "li",
      { class: `frame${t?.library ? " lib" : ""}${t?.status === "resolved" ? " mapped" : ""}` },
      opens ? h("a", { href: vscodeOpenLink(at, repositories), title: snippet ? undefined : title }, label) : h("span", { title }, label),
      t?.status === "resolved" ? h("span", { class: "muted bundle" }, where(f.file, f.line, f.col)) : null,
      snippet ? snippetBox(snippet, where(at.path, at.line, at.column)) : null
    );
  });
  const resolved = trace.traced?.filter((t) => t.status === "resolved").length ?? 0;
  const note = !trace.traced ? "Reading source maps…" : resolved ? `${resolved} of ${trace.frames.length} frames from source maps` : "No source maps: as in the bundle";
  return h(
    "details",
    { class: "frames", open: true },
    h("summary", { class: "muted small" }, `Stack (${trace.frames.length}) · ${note} · click a frame to open it in VS Code`),
    h("ol", {}, rows)
  );
}

// ── A click: element → handler → component → source → request ──────────────

// Script positions from React 19's element stacks, mapped once the maps are read.
const mappedSources = new Map<string, TracedFrame | null>();

function traceSource(src: NonNullable<ClickTrace["source"]>, onResolved: () => void): CodeLocation {
  if (!src.bundled || !src.line) return { path: src.path, line: src.line ?? 1, ...(src.column ? { column: src.column } : {}), resolved: !src.bundled };
  const key = `${src.path}:${src.line}:${src.column ?? 0}`;
  if (!mappedSources.has(key)) {
    mappedSources.set(key, null);
    const file = src.path.replace(/^[a-z][\w+.-]*:\/\/[^/]*/i, "");
    void resolver
      .resolve({ file, line: src.line, ...(src.column ? { col: src.column } : {}) }, src.path)
      .then((t) => {
        mappedSources.set(key, t);
        onResolved();
      })
      .catch(() => undefined);
  }
  const t = mappedSources.get(key);
  return t?.at ?? { path: src.path.replace(/^[a-z][\w+.-]*:\/\/[^/]*/i, ""), line: src.line, ...(src.column ? { column: src.column } : {}), resolved: false };
}

const FRAMEWORK = { react: "React", vue: "Vue", vue2: "Vue 2" } as const;

/** Under a click step: what handled it, in which component, where it's written, and what it sent. */
export function clickTraceRow(
  step: LogStep,
  log: BrowserLog,
  repositories: readonly string[],
  onResolved: () => void,
  onShow: (r: LogRequest) => void
): HTMLElement | null {
  const t = step.trace;
  const outcome = isClickStep(step) ? clickOutcome(log, step) : null;
  const sent = outcome?.requests ?? [];
  if (!t && !sent.length && !outcome?.verdict) return null;
  const at = t?.source ? traceSource(t.source, onResolved) : null;
  const parts: (HTMLElement | string)[] = [];
  if (t?.handler) parts.push(h("span", { class: "handler", title: "The event handler on the element" }, `${t.handler.event} → ${t.handler.name}`));
  if (t?.components.length) {
    parts.push(
      h(
        "span",
        { class: "comp", title: t.components.map((c) => `<${c.name}>${c.file ? ` ${c.file}` : ""}`).join("\n") + "\n(innermost first)" },
        `<${t.components[0]!.name}>`,
        t.components.length > 1 ? h("span", { class: "muted" }, ` in ${t.components.slice(1, 3).map((c) => `<${c.name}>`).join(" in ")}${t.components.length > 3 ? " …" : ""}`) : null
      )
    );
  }
  if (at) {
    parts.push(
      h(
        "a",
        { class: `src${at.resolved ? " mapped" : ""}`, href: vscodeOpenLink(at, repositories), title: at.resolved ? "Where the element is written: open in VS Code" : "A script position (no source map yet): VS Code tries your local build" },
        where(at.path, at.line, at.column)
      )
    );
  }
  for (const r of sent.slice(0, 3)) {
    parts.push(h("button", { class: `link small req${isFailed(r) ? " bad" : ""}`, onclick: () => onShow(r), title: "The request this click started: show it" }, `${r.method} ${splitUrl(r.url).path} → ${r.status || "no answer"}`));
  }
  const arrows: (HTMLElement | string)[] = [];
  parts.forEach((p, i) => arrows.push(...(i ? [h("span", { class: "muted arrow" }, "→"), p] : [p])));
  // What the click did (FR-20261208-417): the answers behind the badge on hover.
  const effect = outcome?.verdict ? h("span", { class: `effect ${outcome.verdict}`, title: outcome.facts.map((f) => f.text).join("\n") }, outcomeBadge(outcome)) : null;
  return h("div", { class: "click-trace", "data-trace": t ? FRAMEWORK[t.framework] : "" }, effect, t ? h("span", { class: "badge fw" }, FRAMEWORK[t.framework]) : null, arrows);
}
