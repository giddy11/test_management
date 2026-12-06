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

// ── tickets, and reading earlier findings from the recorded rows ─────────────

import { bugFindings, featureAnalysis, ticketDiagnosis, ticketSource } from "./sources";
import { featureAgent, ticket, ticketAgent } from "./testData";

test("a ticket the agent called a bug fills Bug Fix from the agent's draft, and keeps the customer's own words", () => {
  const s = ticketSource({ ticket, diagnosis: { agent: ticketAgent, matched: [] } });
  assert.equal(s.category, "bug_fix");
  assert.equal(s.label, "TKT-20261205-042");
  assert.equal(s.values.title, "TKT-20261205-042: Sign-in fails for accounts without a profile");
  assert.equal(s.values.steps, "Create an account without a profile\nSign in");
  assert.equal(s.values.area, "server/auth/login.ts");
  assert.deepEqual(s.relatedFiles, ["server/auth/login.ts"]);
  assert.match(s.extras[0].body, /What the customer wrote/);
  assert.match(s.extras[0].body, /Every time I sign in it says something went wrong/);
  assert.match(s.extras[0].body, /1 screenshot or file attached in ServiceDesk4u \(not included here\)/);
  const diag = s.extras[1].body;
  assert.match(diag, /Diagnosis:\*\* A bug in the code \(high confidence\)/);
  assert.match(diag, /Evidence in the code:\*\*\n- `server\/auth\/login\.ts:42` — reads profile\.name/);
  assert.match(diag, /Workaround for the customer/);
  assert.deepEqual(missingInputs("bug_fix", s.values, false), []);
});

test("a ticket never carries the customer's name, company or the reply drafted for them", () => {
  const s = ticketSource({ ticket, diagnosis: { agent: ticketAgent, matched: [] } });
  assert.doesNotMatch(JSON.stringify(s), /Casey|Acme|thanks for letting us know/);
});

test("a ticket with no diagnosis follows what the customer filed it as", () => {
  assert.equal(ticketSource({ ticket }).category, "bug_fix");
  assert.equal(ticketSource({ ticket: { ...ticket, type: "feature_request" } }).category, "new_feature");
  const c = ticketSource({ ticket: { ...ticket, type: "complaint" } });
  assert.equal(c.category, "custom");
  assert.match(c.values.instructions, /Every time I sign in/);
  assert.match(c.values.instructions, /Work out whether this is a bug/);
  assert.deepEqual(missingInputs("custom", c.values, false), []);
  assert.equal(c.extras.length, 1);
});

test("the diagnosis decides when it is clear: a missing feature, or something that isn't a code bug", () => {
  const gap = ticketSource({ ticket, diagnosis: { agent: { ...ticketAgent, diagnosis: "feature_gap", bugDraft: null, featureDraft: { title: "Sign in with a code", description: "Let people sign in with a one-time code." } }, matched: [] } });
  assert.equal(gap.category, "new_feature");
  assert.equal(gap.values.name, "TKT-20261205-042: Sign in with a code");
  assert.equal(gap.values.description, "Let people sign in with a one-time code.");
  const designed = ticketSource({ ticket, diagnosis: { agent: { ...ticketAgent, diagnosis: "works_as_designed", bugDraft: null }, matched: [] } });
  assert.equal(designed.category, "bug_fix"); // filed as a bug, and the diagnosis is shown for the agent to weigh
  assert.match(designed.extras[1].body, /Works as designed/);
  const complaint = ticketSource({ ticket: { ...ticket, type: "complaint" }, diagnosis: { agent: { ...ticketAgent, diagnosis: "works_as_designed", bugDraft: null }, matched: [] } });
  assert.equal(complaint.category, "custom");
  assert.match(complaint.values.instructions, /works as designed here/);
});

test("a reopened ticket and the team's reply are passed on", () => {
  const s = ticketSource({ ticket: { ...ticket, reopenReason: "Still broken on Safari", adminResponse: "We are looking at it." } });
  assert.match(s.extras[0].body, /Reopened\.\*\* The customer said: Still broken on Safari/);
  assert.match(s.extras[0].body, /The team's response so far:\*\* We are looking at it\./);
});

test("the newest report with something in it is the one used, and failing tests come from the newest run that has any", () => {
  const stored = [
    { agent: null, runs: [] },
    { agent: { ...investigation, summary: "newer", rootCause: "newer cause" }, runs: [{ failures: [{ name: "a", message: "m", file: "f.ts", line: 1 }] }] },
    { agent: investigation, runs: [{ failures: [{ name: "older", message: "x", file: null, line: null }] }] },
  ];
  const f = bugFindings(stored);
  assert.equal(f.investigation!.rootCause, "newer cause");
  assert.deepEqual(f.failures.map((x) => x.name), ["a"]);
  assert.deepEqual(bugFindings([]), { investigation: null, failures: [] });
  assert.equal(bugFindings([{ agent: { ...investigation, summary: "", rootCause: "", files: [] } }]).investigation, null);
});

test("the newest feature analysis and ticket diagnosis are used, and matches carry the agent's reason", () => {
  assert.equal(featureAnalysis([{ report: {} }, { report: { agent: featureAgent } }])!.agent, featureAgent);
  assert.equal(featureAnalysis([]), null);
  const d = ticketDiagnosis([{ report: { agent: ticketAgent, matched: [{ type: "bug", id: "b", referenceCode: "bf-014", title: "Login 500", status: "Open" }] } }])!;
  assert.equal(d.matched[0].why, "Same crash");
  assert.equal(ticketDiagnosis([{ report: {} }]), null);
});

// ── Several at once ──────────────────────────────────────────────────────────

import { combineSources, MAX_COMBINED } from "./sources";

const bug2: BugItem = { ...bug, id: "44444444-4444-4444-8444-444444444444", referenceCode: "BF-015", title: "Logout leaves the session cookie", description: "Click log out.\nThe cookie stays in the browser.", stepsToReproduce: ["Log in", "Log out"], expectedBehavior: "The cookie is removed", actualBehavior: "The cookie stays" };
const asPrompt = (s: ReturnType<typeof combineSources>) => buildPrompt({ category: s.category, values: s.values, agent: "generic", detail: "standard", choices: DEFAULT_CHOICES, facts: EMPTY_FACTS, relatedFiles: s.relatedFiles, extras: s.extras }).text;

test("two bugs become one Bug Fix, and each keeps its own details and findings under its own headings", () => {
  const s = combineSources([bugSource({ bug, investigation }), bugSource({ bug: bug2 })]);
  assert.equal(s.category, "bug_fix");
  assert.equal(s.label, "BF-014, BF-015");
  assert.equal(s.values.count, "2");
  assert.equal(s.values.title, "BF-014, BF-015");
  assert.match(s.values.description, /- BF-014: Login returns 500 for users without a profile\n- BF-015: Logout leaves the session cookie/);
  assert.deepEqual(missingInputs("bug_fix", s.values, false), []);
  assert.deepEqual(s.extras.map((e) => e.heading), [
    "BF-014 · Details",
    "BF-014 · Bug report (ServiceDesk4u)",
    "BF-014 · Earlier investigation (ServiceDesk4u bug agent)",
    "BF-015 · Details",
    "BF-015 · Bug report (ServiceDesk4u)",
  ]);
  // The form holds one set of fields, so what each bug's form would have held goes in its details.
  assert.match(s.extras[0].body, /Create a user with no profile/);
  assert.match(s.extras[3].body, /The cookie stays/);
});

test("the prompt for several bugs is worded for several, and has every bug's details in it", () => {
  const text = asPrompt(combineSources([bugSource({ bug, investigation }), bugSource({ bug: bug2 })]));
  assert.match(text, /^# Fix 2 bugs: BF-014, BF-015/);
  assert.match(text, /Reproduce each bug first/);
  assert.match(text, /### BF-014 · Details/);
  assert.match(text, /### BF-015 · Details/);
  assert.match(text, /A user created through invite has no profile row/);
  assert.match(text, /The cookie stays in the browser/);
  assert.doesNotMatch(text, /Fix bug:/);
});

test("one bug, or a count of one, keeps the wording for a single bug", () => {
  const one = bugSource({ bug });
  assert.equal(combineSources([one]), one);
  assert.match(asPrompt(one), /^# Fix bug: BF-014/);
  assert.match(asPrompt({ ...one, values: { ...one.values, count: "1" } } as typeof one), /^# Fix bug: BF-014/);
});

test("two feature requests become one New Feature, with the analysis of the one that has it", () => {
  const second: FeatureItem = { ...feature, id: "55555555-5555-4555-8555-555555555555", referenceCode: "FR-20261102-003", title: "Weekly summary page" };
  const s = combineSources([featureSource({ feature, analysis: { agent: analysis, fit: null } }), featureSource({ feature: second })]);
  assert.equal(s.category, "new_feature");
  assert.equal(s.label, "FR-20261101-002, FR-20261102-003");
  assert.equal(s.values.count, "2");
  assert.equal(s.values.name, "FR-20261101-002, FR-20261102-003");
  assert.deepEqual(missingInputs("new_feature", s.values, false), []);
  assert.ok(s.extras.some((e) => e.heading === "FR-20261101-002 · Feature Fit analysis (ServiceDesk4u)"));
  assert.ok(!s.extras.some((e) => e.heading.startsWith("FR-20261102-003 · Feature Fit")));
  const text = asPrompt(s);
  assert.match(text, /^# Implement 2 features: /);
  assert.match(text, /Weekly summary page/);
  assert.match(text, /Daily digest email/);
});

test("a bug with a ticket is still a Bug Fix, and a bug with a feature becomes a Custom Task that works through them one at a time", () => {
  const t = ticketSource({ ticket });
  const together = combineSources([bugSource({ bug }), t]);
  assert.equal(together.category, "bug_fix");
  assert.equal(together.label, "BF-014, TKT-20261205-042");

  const mixed = combineSources([bugSource({ bug }), featureSource({ feature })]);
  assert.equal(mixed.category, "custom");
  assert.equal(mixed.values.count, "2");
  assert.equal(mixed.values.title, "2 items: BF-014, FR-20261101-002");
  assert.match(mixed.values.instructions, /Work through these 2 items one at a time/);
  assert.match(mixed.values.instructions, /- FR-20261101-002: Daily digest email/);
  assert.deepEqual(missingInputs("custom", mixed.values, false), []);
  assert.ok(mixed.extras.some((e) => e.heading === "BF-014 · Details") && mixed.extras.some((e) => e.heading === "FR-20261101-002 · Details"));
  assert.match(asPrompt(mixed), /Daily digest email/);
});

test("a long list is named by its first three, files are joined without repeats, and notes say which item they are about", () => {
  const five = [1, 2, 3, 4, 5].map((n) => bugSource({ bug: { ...bug, id: `b${n}`, referenceCode: `BF-00${n}`, title: `Bug ${n}` } }));
  assert.equal(combineSources(five).label, "BF-001, BF-002, BF-003 and 2 more");
  assert.equal(combineSources(five.slice(0, 3)).label, "BF-001, BF-002, BF-003");

  const other = { ...investigation, files: [{ path: "server/auth/login.ts", line: 1, why: "again" }, { path: "server/auth/logout.ts", line: 5, why: "clears the cookie" }] };
  const s = combineSources([{ ...bugSource({ bug, investigation }), notes: ["No investigation yet."] }, bugSource({ bug: bug2, investigation: other })]);
  assert.deepEqual(s.relatedFiles, ["server/auth/login.ts", "server/auth/routes.ts", "server/auth/logout.ts"]);
  assert.deepEqual(s.notes, ["BF-014: No investigation yet."]);
});

test("nothing to combine is an error, and the most that go in one prompt is ten", () => {
  assert.throws(() => combineSources([]), /Pick at least one/);
  assert.equal(MAX_COMBINED, 10);
});
