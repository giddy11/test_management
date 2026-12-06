// templates/performance.ts — "Performance Optimization": measure, fix the biggest cost, measure again.
import { rulesFor, step, extra, type CategoryDef } from "../template";

const R = rulesFor("change");

export const performance: CategoryDef = {
  id: "performance",
  label: "Performance Optimization",
  icon: "⚡",
  description: "Find and fix a bottleneck, with measurements before and after.",
  mode: "change",
  fields: [
    { id: "target", label: "Target file, endpoint or feature", kind: "text", required: "unless-code", placeholder: "GET /api/v1/reports/export" },
    { id: "symptom", label: "What is slow", kind: "area", required: true, rows: 3, placeholder: "e.g. the export takes 40 s with 50k rows" },
    { id: "measurements", label: "Measurements or profiling output", kind: "code", rows: 3, placeholder: "Timings, a query plan, a profile (optional)" },
    { id: "goal", label: "Performance goal", kind: "text", placeholder: "e.g. under 2 s for 50k rows (optional)" },
    { id: "constraints", label: "Constraints", kind: "area", rows: 2, placeholder: "e.g. no new infrastructure; keep results identical" },
  ],
  title: (v) => `Optimize performance: ${v.target || "the selected code"}`,
  objective: (v, c) =>
    `Find and fix the performance bottleneck in ${c.focus ?? "the code below"}${v.goal ? `, aiming for: ${v.goal.trim()}` : ""}. Measure before and after, and don't change what the code does.`,
  instructions: (v, c) => [
    R("understand", c, {
      text: `Before changing anything, understand the hot path in ${c.focus ?? "this code"}: what runs, how often, on how much data, and what it calls (database, network, disk, other services).`,
      short: "Understand the hot path: what runs, how often, on how much data.",
    }),
    R("identify", c, "Identify the modules, files, queries and dependencies on that path."),
    step(
      v.measurements
        ? "Start from the measurements above and confirm them yourself where you can: get a baseline (timing, profile, query plan, bundle or render analysis, whichever fits this stack) before you change anything."
        : "Measure first: get a baseline (timing, profile, query plan, bundle or render analysis, whichever fits this stack) before you change anything. Don't guess.",
      "Measure a baseline first; don't guess."
    ),
    R("rootCause", c, {
      text: "Rank the costs and find what dominates: algorithmic complexity, N+1 queries or missing indexes, repeated work that could be cached or batched, needless re-renders or recomputation, large payloads, blocking I/O, memory churn.",
      short: "Rank the costs and find what dominates.",
    }),
    R("implement", c, "Fix the biggest bottleneck first with the smallest change that removes it, then measure again. Stop when the goal is met or the next gain isn't worth the complexity."),
    R("edgeCases", c, "Check the extremes and the trade-offs: very large and empty inputs, cold caches and cache invalidation (stale data), concurrency, and memory against speed."),
    R("tests", c, "Make sure the behaviour is pinned by tests before you optimize, add tests for the cases you touched, and add a benchmark or a regression guard if the project has a place for one."),
    R("runTests", c),
    extra("List the next two hotspots you'd look at, with the evidence for each."),
  ],
  constraints: (v, c) => [
    step("Behaviour must not change: the same results, ordering, errors and side effects.", "Behaviour must not change."),
    R("conventions", c),
    R("minimal", c, "No speculative micro-optimizations and no unrelated cleanup. Don't make the code much harder to read for a small gain."),
    R("reuse", c, "Reuse the caching, batching and query helpers the project already has. Don't add infrastructure (a cache server, a queue) or a dependency without saying so and why."),
  ],
  deliverables: (v, c) => [
    step("The baseline and the result after your change, with the same measurement method."),
    step("What the bottleneck was, and the evidence."),
    R("filesChanged", c),
    step("The tests and their results."),
    R("assumptions", c, "Trade-offs you made, assumptions, limitations, and what to monitor in production."),
  ],
};
