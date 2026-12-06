// Starting a prompt from a bug report or a feature request.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bugSource, extractError, featureSource } from "./sources";
import { buildPrompt, missingInputs } from "./build";
import { DEFAULT_CHOICES, EMPTY_FACTS } from "./types";
import type { BugItem, FeatureItem, FeatureReport } from "../api/servicedesk4uClient";
import type { AgentReport } from "../bugs/outcome";

const bug: BugItem = {
  id: "11111111-1111-4111-8111-111111111111",
  referenceCode: "BF-014",
  projectId: "p",
  title: "Login returns 500 for users without a profile",
  description: "Sign in as a new user.\nTypeError: Cannot read properties of undefined (reading 'name')\n    at login (server/auth/login.ts:42:18)\n    at handler (server/auth/routes.ts:10:3)\nThen the page shows a generic error.",
  stepsToReproduce: ["Create a user with no profile", "Sign in"],
  expectedBehavior: "The user is signed in",
  actualBehavior: "A 500 page",
  environment: "Production, Chrome",
  severity: "Major",
  priority: "High",
  status: "Open",
  assignedTo: null,
  reportedBy: { id: "u", name: "Pat Tester" },
  createdAt: "2026-12-01T00:00:00Z",
};

const investigation: AgentReport = {
  summary: "login() reads user.profile.name without a null check.",
  reproduction: "confirmed",
  reproductionDetail: "server/auth/login.spec.ts fails",
  rootCause: "A user created through invite has no profile row.",
  files: [
    { path: "server/auth/login.ts", line: 42, why: "reads profile.name" },
    { path: "server/auth/routes.ts", line: 10, why: "calls login" },
  ],
  flow: ["POST /login", "login()", "profile lookup"],
  coverage: "",
  recommendedFix: "Treat a missing profile as an empty one.",
  sideEffects: ["Invite flow also creates users without profiles"],
  regressionTests: [{ runner: "jest:server", path: "server/auth/login.spec.ts", name: "signs in without a profile" }],
  needsManual: false,
  manualReason: "",
};

test("a bug fills in the Bug Fix form, with its steps, behaviour and the error found in it", () => {
  const s = bugSource({ bug });
  assert.equal(s.category, "bug_fix");
  assert.equal(s.label, "BF-014");
  assert.equal(s.values.title, "BF-014: Login returns 500 for users without a profile");
  assert.equal(s.values.steps, "Create a user with no profile\nSign in");
  assert.equal(s.values.expected, "The user is signed in");
  assert.equal(s.values.actual, "A 500 page");
  assert.equal(s.values.error, "TypeError: Cannot read properties of undefined (reading 'name')\n    at login (server/auth/login.ts:42:18)\n    at handler (server/auth/routes.ts:10:3)");
  assert.deepEqual(missingInputs("bug_fix", s.values, false), []);
  assert.match(s.extras[0].body, /Severity: Major/);
  assert.match(s.extras[0].body, /Environment: Production, Chrome/);
  // The reporter's name isn't needed to fix the bug.
  assert.doesNotMatch(JSON.stringify(s), /Pat Tester/);
  assert.deepEqual(s.relatedFiles, []);
});

test("the bug agent's earlier findings and the failing tests are carried over", () => {
  const s = bugSource({ bug, investigation, failures: [{ name: "signs in without a profile", message: "expected 200, got 500\n  at login.spec.ts:12", file: "server/auth/login.spec.ts", line: 12 }] });
  assert.deepEqual(s.relatedFiles, ["server/auth/login.ts", "server/auth/routes.ts", "server/auth/login.spec.ts"]);
  assert.equal(s.values.area, "server/auth/login.ts");
  assert.equal(bugSource({ bug }).values.area, "");
  const inv = s.extras.find((e) => e.heading.startsWith("Earlier investigation"))!;
  assert.match(inv.body, /Check it against the current code/);
  assert.match(inv.body, /Reproduced:\*\* yes, by a failing test/);
  assert.match(inv.body, /A user created through invite has no profile row/);
  assert.match(inv.body, /`server\/auth\/login\.ts:42` — reads profile\.name/);
  assert.match(inv.body, /Treat a missing profile as an empty one/);
  assert.match(inv.body, /Invite flow also creates users/);
  const failing = s.extras.find((e) => e.heading === "Failing tests")!;
  assert.match(failing.body, /signs in without a profile\*\* \(`server\/auth\/login\.spec\.ts:12`\)/);
  assert.match(failing.body, /expected 200, got 500/);

  const { text } = buildPrompt({ category: s.category, values: s.values, agent: "claude_code", detail: "standard", choices: DEFAULT_CHOICES, facts: EMPTY_FACTS, relatedFiles: s.relatedFiles, extras: s.extras });
  assert.match(text, /# Fix bug: BF-014: Login returns 500/);
  assert.match(text, /### Earlier investigation \(ServiceDesk4u bug agent\)/);
  assert.match(text, /Related files:\n {2}- @server\/auth\/login\.ts/);
});

test("with no stack trace in the bug, the first failing test's message is the error", () => {
  const plain = { ...bug, description: "It just breaks.", actualBehavior: null };
  assert.equal(bugSource({ bug: plain }).values.error, "");
  const s = bugSource({ bug: plain, failures: [{ name: "login test", message: "AssertionError: boom", file: null, line: null }] });
  assert.equal(s.values.error, "login test\nAssertionError: boom");
});

test("extractError finds an error and its stack, and nothing in ordinary text", () => {
  assert.equal(extractError("All good here. Nothing wrong."), "");
  assert.equal(extractError("It failed with ValueError: bad input"), "It failed with ValueError: bad input");
  const py = 'Traceback (most recent call last):\n  File "a.py", line 3, in <module>\n    run()\nValueError: bad';
  assert.match(extractError(py), /^Traceback[\s\S]*File "a\.py", line 3/);
  const long = `Error: x\n${Array.from({ length: 40 }, (_, i) => `    at f${i} (a.js:${i}:1)`).join("\n")}`;
  assert.equal(extractError(long).split("\n").length, 16);
});

const feature: FeatureItem = {
  id: "22222222-2222-4222-8222-222222222222",
  referenceCode: "FR-20261101-002",
  projectId: "p",
  title: "Daily digest email",
  description: "Send me one email a day instead of one per ticket.",
  status: "planned",
  category: "Notifications",
  module: "server/modules/notifications",
  referenceLinks: ["https://example.com/digest"],
  submittedBy: { id: "u", name: "Sam Customer" },
  assignedTo: null,
  upvoteCount: 12,
  commentCount: 3,
  adminResponse: "We like this.",
  createdAt: "2026-11-01T00:00:00Z",
};

const analysis = {
  headline: "Quick win: the mailer already batches",
  size: "S",
  estimate: "2–3 days",
  userStory: "As a user, I want a daily digest, so that my inbox stays quiet.",
  acceptanceCriteria: ["Given a daily preference, when 8am comes, then one email lists yesterday's tickets", "Users can opt out"],
  existingSupport: [{ path: "server/mailer.ts", line: 3, what: "sends email" }],
  plan: [{ step: "Add a digest job", files: ["server/jobs/digest.ts"] }],
  files: [
    { path: "server/mailer.ts", change: "edit", why: "digest template" },
    { path: "server/jobs/digest.ts", change: "new", why: "the job" },
  ],
  risks: ["Time zones"],
  openQuestions: ["Which hour?"],
  related: [{ code: "FR-20261020-001", relation: "builds_on", why: "settings page" }],
  alternatives: [],
  wow: "Reply to snooze.",
} as unknown as FeatureReport;

test("a feature request fills in the New Feature form, with its analysis when it has one", () => {
  const plain = featureSource({ feature });
  assert.equal(plain.category, "new_feature");
  assert.equal(plain.values.name, "FR-20261101-002: Daily digest email");
  assert.equal(plain.values.module, "server/modules/notifications");
  assert.equal(plain.values.criteria, "");
  assert.deepEqual(missingInputs("new_feature", plain.values, false), []);
  assert.match(plain.extras[0].body, /Demand: 12 upvotes and 3 comments/);
  assert.match(plain.extras[0].body, /Team response:\*\* We like this/);
  assert.match(plain.extras[0].body, /https:\/\/example\.com\/digest/);
  assert.equal(plain.extras.length, 1);
  assert.doesNotMatch(JSON.stringify(plain), /Sam Customer/);

  const s = featureSource({ feature, analysis: { agent: analysis, fit: null } });
  assert.equal(s.values.business, "As a user, I want a daily digest, so that my inbox stays quiet.");
  assert.equal(s.values.criteria.split("\n").length, 2);
  // Files that exist are related; a file the plan creates isn't yet.
  assert.deepEqual(s.relatedFiles, ["server/mailer.ts"]);
  const fit = s.extras.find((e) => e.heading.startsWith("Feature Fit"))!;
  assert.match(fit.body, /Size:\*\* S, about 2–3 days/);
  assert.match(fit.body, /`server\/jobs\/digest\.ts` \(new\)/);
  assert.match(fit.body, /pick the most reasonable answer/);
  assert.match(fit.body, /FR-20261020-001 \(builds on\)/);

  const { text } = buildPrompt({ category: s.category, values: s.values, agent: "generic", detail: "standard", choices: DEFAULT_CHOICES, facts: EMPTY_FACTS, relatedFiles: s.relatedFiles, extras: s.extras });
  assert.match(text, /- Users can opt out/);
  assert.match(text, /### Feature Fit analysis \(ServiceDesk4u\)/);
});
