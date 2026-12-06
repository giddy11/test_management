// media/bugs.js — the Bug reports view. Plain DOM, no framework.
// Everything from the server or the model goes in through textContent, never
// innerHTML.
(function () {
  const vscode = acquireVsCodeApi();
  const app = document.getElementById("app");
  const saved = vscode.getState() || {};
  // Filters and drafts, kept across re-renders and view reloads.
  const ui = {
    search: saved.search || "",
    status: saved.status || "unresolved",
    severity: saved.severity || "",
    instructions: saved.instructions || {},
  };
  let state = null;

  const send = (msg) => vscode.postMessage(msg);
  const persist = () => vscode.setState(ui);

  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "className") el.className = v;
      else if (k === "value") el.value = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }
  const link = (text, onclick, attrs) => h("a", { href: "#", ...(attrs || {}), onclick: (e) => (e.preventDefault(), e.stopPropagation(), onclick()) }, text);

  const UNRESOLVED = ["Open", "In Progress", "Reopened"];
  // Every mode the agent has. The host says which are on (state.modes): for
  // now Investigate and Apply fix, with no test runs.
  const MODES = [
    { mode: "investigate", label: "Investigate", hint: "Find the cause. Changes nothing." },
    { mode: "test", label: "Run bug test", hint: "Run the tests that check it." },
    { mode: "regression", label: "Regression test", hint: "Write a test that reproduces it." },
    { mode: "fix", label: "Apply fix", hint: "Propose a fix; you review and approve each change." },
    { mode: "verify", label: "Verify fix", hint: "Re-run its tests. Changes nothing." },
    { mode: "setup", label: "Set up tests", hint: "No test runner for this code? Add one and the bug's first test." },
  ];
  const enabledModes = () => MODES.filter((m) => !state || !state.modes || state.modes.includes(m.mode));
  const testsOn = () => Boolean(state && state.testsEnabled);
  const MODE_NAME = { investigate: "Investigate", test: "Bug test", regression: "Regression test", fix: "Fix", verify: "Verify", setup: "Test setup" };
  const ACTION = { list_dir: "Looking at", read_file: "Reading", grep: "Searching", run_tests: "Running tests", write_file: "Proposing a new file", edit_file: "Proposing a change", view_attachment: "Opening", install_packages: "Proposing to install", report: "Writing the report" };

  // How each outcome looks.
  const TONE = {
    reproduced: "warn", suspected: "warn", not_reproduced: "neutral", inconclusive: "neutral",
    test_passed: "good", test_failed: "bad", no_tests: "neutral", error: "bad",
    fix_applied: "info", fix_verified: "good", fix_failed: "bad", fix_rejected: "neutral", no_change: "neutral",
    verified: "good", not_verified: "bad",
  };
  const label = (o) => (state && state.outcomeLabels && state.outcomeLabels[o]) || o;
  const pill = (text, tone, title) => h("span", { className: `pill ${tone || "neutral"}`, title }, text);
  const outcomePill = (o, title) => pill(label(o), TONE[o], title);
  const severityTone = (s) => (s === "Critical" ? "bad" : s === "Major" ? "warn" : "neutral");
  const statusTone = (s) => (s === "Verified" || s === "Closed" ? "good" : s === "Fixed" ? "info" : s === "In Progress" ? "warn" : "neutral");

  function ago(iso) {
    if (!iso) return "";
    const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 60) return "just now";
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    if (s < 30 * 86400) return `${Math.floor(s / 86400)}d ago`;
    return new Date(iso).toLocaleDateString();
  }
  const date = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");
  const envBadge = () => (state.environment === "test" ? h("span", { className: "env-test", title: "Using the test environment" }, "TEST") : null);

  // The latest check of each kind on a bug.
  const checksOf = (bugId) => (state.checks && state.checks[bugId]) || {};
  const newest = (...cs) => cs.filter(Boolean).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0];

  function bugBadges(bug) {
    const c = checksOf(bug.id);
    const out = [];
    if (c.investigate) out.push(pill("Investigated", "good", `${label(c.investigate.outcome)} · ${ago(c.investigate.createdAt)}${c.investigate.userName ? ` by ${c.investigate.userName}` : ""}`));
    const t = newest(c.test, c.regression);
    if (t) out.push(outcomePill(t.outcome, `${MODE_NAME[t.kind]} · ${ago(t.createdAt)}${t.userName ? ` by ${t.userName}` : ""}`));
    const f = newest(c.fix, c.verify);
    if (f) out.push(outcomePill(f.outcome, `${MODE_NAME[f.kind]} · ${ago(f.createdAt)}${f.userName ? ` by ${f.userName}` : ""}`));
    else if (c.investigate && c.investigate.outcome !== "not_reproduced") out.push(outcomePill(c.investigate.outcome));
    const run = state.runs[bug.id];
    if (run && run.status === "running") out.unshift(pill("Running…", "info"));
    return out;
  }

  function filtered() {
    const q = ui.search.trim().toLowerCase();
    return state.bugs.filter((b) => {
      if (ui.status === "unresolved" && !UNRESOLVED.includes(b.status)) return false;
      if (ui.status && ui.status !== "unresolved" && ui.status !== "all" && b.status !== ui.status) return false;
      if (ui.severity && b.severity !== ui.severity) return false;
      if (!q) return true;
      return [b.referenceCode, b.title, b.description, b.environment || "", b.assignedTo ? b.assignedTo.name : ""].join(" ").toLowerCase().includes(q);
    });
  }

  // ── views ──────────────────────────────────────────────────────────────────

  function signedOut() {
    return h(
      "div",
      { className: "stack" },
      h("p", null, "See your project's bug reports here, and let the agent investigate them and propose fixes in your code, for you to review."),
      h("button", { onclick: () => send({ type: "signIn" }) }, "Sign in to ServiceDesk4u"),
      h("p", { className: "muted small" }, "Server: ", envBadge(), h("code", null, state.apiUrl || ""), " · ", link("change", () => send({ type: "openSettings" })))
    );
  }

  function header() {
    const projects = h(
      "select",
      { onchange: (e) => send({ type: "selectProject", projectId: e.target.value }), "aria-label": "Project" },
      !state.projects.length ? h("option", { value: "" }, "No projects") : null,
      ...state.projects.map((p) => h("option", { value: p.id, selected: p.id === state.projectId }, p.name))
    );
    const folders =
      state.folders.length > 1
        ? h(
            "select",
            { onchange: (e) => send({ type: "selectFolder", folder: e.target.value }), "aria-label": "Code folder" },
            ...state.folders.map((f) => h("option", { value: f.path, selected: f.path === state.folder }, f.name))
          )
        : null;
    return h(
      "div",
      { className: "stack header" },
      h("div", { className: "row between" }, h("strong", null, envBadge(), "Bug reports"), pill("Connected", "good", state.email ? `Signed in as ${state.email}` : "")),
      h("div", { className: "row" }, projects, h("button", { className: "secondary icon", title: "Refresh", onclick: () => send({ type: "refresh" }), disabled: state.loading }, "↻")),
      folders,
      !state.folders.length ? h("p", { className: "error small" }, "Open your code folder in VS Code: the agent works in it.") : null
    );
  }

  function summary() {
    const bugs = state.bugs;
    const unresolved = bugs.filter((b) => UNRESOLVED.includes(b.status)).length;
    const count = (fn) => bugs.filter((b) => fn(checksOf(b.id))).length;
    const testOutcome = (c) => (newest(c.test, c.regression) || {}).outcome;
    // Without test runs, the test counts would only ever be zero: leave them out.
    const stats = [
      ["Total", bugs.length],
      ["Investigated", count((c) => c.investigate)],
      ["Reproduced", count((c) => (c.investigate && c.investigate.outcome === "reproduced") || (c.regression && c.regression.outcome === "test_failed"))],
      ...(testsOn()
        ? [
            ["With regression test", count((c) => c.regression && ["test_failed", "test_passed"].includes(c.regression.outcome))],
            ["Tests passed", count((c) => testOutcome(c) === "test_passed")],
            ["Tests failed", count((c) => testOutcome(c) === "test_failed")],
          ]
        : []),
      ["Fixed in code", count((c) => c.fix && ["fix_applied", "fix_verified"].includes(c.fix.outcome))],
      ...(testsOn() ? [["Verified", count((c) => (c.verify && c.verify.outcome === "verified") || (c.fix && c.fix.outcome === "fix_verified"))]] : []),
      ["Needs a person", count((c) => Object.values(c).some((x) => ["error", "inconclusive", "no_tests"].includes(x.outcome)))],
    ];
    return h(
      "div",
      { className: "card stack" },
      h("div", { className: "row between" }, h("span", { className: "small" }, state.loading ? "Fetching bug reports…" : `${bugs.length} bug report${bugs.length === 1 ? "" : "s"} fetched`), unresolved ? pill(`${unresolved} unresolved`, "warn") : pill("All resolved", "good")),
      state.loading ? h("progress") : null,
      h("div", { className: "stats" }, ...stats.map(([l, n]) => h("div", { className: "stat" }, h("div", { className: "n" }, n), h("div", { className: "l" }, l))))
    );
  }

  function filters() {
    const search = h("input", {
      type: "search",
      id: "bug-search",
      placeholder: "Search bugs…",
      value: ui.search,
      oninput: (e) => {
        ui.search = e.target.value;
        persist();
        renderList();
      },
    });
    const status = h(
      "select",
      { "aria-label": "Status", onchange: (e) => ((ui.status = e.target.value), persist(), render()) },
      ...[
        ["unresolved", "Unresolved"],
        ["all", "All statuses"],
        ["Open", "Open"],
        ["In Progress", "In progress"],
        ["Reopened", "Reopened"],
        ["Fixed", "Fixed"],
        ["Verified", "Verified"],
        ["Closed", "Closed"],
      ].map(([v, l]) => h("option", { value: v, selected: ui.status === v }, l))
    );
    const severity = h(
      "select",
      { "aria-label": "Severity", onchange: (e) => ((ui.severity = e.target.value), persist(), render()) },
      ...[["", "All severities"], ["Critical", "Critical"], ["Major", "Major"], ["Minor", "Minor"], ["Trivial", "Trivial"]].map(([v, l]) => h("option", { value: v, selected: ui.severity === v }, l))
    );
    return h("div", { className: "stack" }, search, h("div", { className: "filters" }, status, severity));
  }

  function batchCard() {
    if (!testsOn()) return null;
    const b = state.batch;
    const list = filtered();
    if (b && b.status === "running") {
      return h(
        "div",
        { className: "card stack" },
        h("div", { className: "section-title" }, "Batch actions", pill("Test execution", "info")),
        h("p", { className: "small" }, `Running ${b.done + 1} of ${b.total}: ${b.current}`),
        h("progress", { max: String(b.total), value: String(b.done) }),
        h("button", { className: "secondary", onclick: () => send({ type: "cancel" }) }, "Stop")
      );
    }
    const count = (o) => (b ? b.results.filter((r) => r.outcome === o).length : 0);
    return h(
      "div",
      { className: "card stack" },
      h("div", { className: "section-title" }, "Batch actions", pill("Test execution", "info")),
      h(
        "button",
        { disabled: !list.length || state.busy, onclick: () => send({ type: "runAll", bugIds: list.map((x) => x.id) }), title: "Finds and runs the tests that check each bug in the list, one at a time. Changes no files." },
        `Run all bug tests (${list.length})`
      ),
      b
        ? h(
            "p",
            { className: "small muted" },
            `${b.status === "cancelled" ? "Stopped after" : "Last run:"} ${b.done} of ${b.total}: ${count("test_passed")} passed, ${count("test_failed")} failed, ${count("no_tests")} with no tests, ${count("error")} couldn't run.`
          )
        : h("p", { className: "small muted" }, "Runs the bugs in the list below, as filtered.")
    );
  }

  function bugCard(bug) {
    const run = state.runs[bug.id];
    const disabled = state.busy;
    const quick = (mode, text) => h("button", { className: mode === "investigate" ? "" : "secondary", disabled, onclick: (e) => (e.stopPropagation(), send({ type: "run", bugId: bug.id, mode, instructions: "" })) }, text);
    return h(
      "div",
      { className: `card bug${run && run.status === "running" ? " running" : ""}`, onclick: () => send({ type: "select", bugId: bug.id }), tabindex: "0", onkeydown: (e) => e.key === "Enter" && send({ type: "select", bugId: bug.id }) },
      h("div", { className: "row between" }, h("span", { className: "title" }, `${bug.referenceCode}: ${bug.title}`), pill(bug.severity, severityTone(bug.severity))),
      h("div", { className: "small muted" }, [bug.status, date(bug.createdAt), bug.assignedTo ? `assigned to ${bug.assignedTo.name}` : "unassigned"].join(" · ")),
      h("div", { className: "badges" }, ...bugBadges(bug)),
      h("div", { className: "actions" }, quick("investigate", "Investigate"), testsOn() ? quick("test", "Run test") : quick("fix", "Apply fix"), h("button", { className: "secondary", title: "Build a prompt from this bug for your own AI coding agent", onclick: (e) => (e.stopPropagation(), send({ type: "aiPrompt", bugId: bug.id })) }, "AI fix prompt"), h("button", { className: "secondary", onclick: (e) => (e.stopPropagation(), send({ type: "select", bugId: bug.id })) }, "More…"))
    );
  }

  function renderList() {
    const holder = document.getElementById("bug-list");
    if (!holder) return;
    holder.replaceChildren();
    const list = filtered();
    if (state.bugsError) holder.append(h("p", { className: "error" }, state.bugsError));
    else if (!state.loading && !state.bugs.length) holder.append(h("p", { className: "muted" }, "This project has no bug reports yet."));
    else if (!state.loading && !list.length) holder.append(h("p", { className: "muted" }, "No bugs match these filters."));
    for (const b of list) holder.append(bugCard(b));
    const count = document.getElementById("bug-count");
    if (count) count.textContent = `${list.length} shown`;
  }

  // ── one bug ────────────────────────────────────────────────────────────────

  const fileLink = (p, line) => link(`${p}${line ? `:${line}` : ""}`, () => send({ type: "openFile", path: p, line }), { className: "file", title: "Open in the editor" });

  function runsView(runs) {
    if (!runs || !runs.length) return null;
    return h(
      "div",
      null,
      h("strong", null, "Tests run"),
      ...runs.map((r) =>
        h(
          "div",
          { className: "run-row" },
          h(
            "div",
            { className: "row between" },
            h("span", { className: "mono" }, `${r.runner}${r.path ? ` ${r.path}` : " (whole suite)"}${r.pattern ? ` -t "${r.pattern}"` : ""}`),
            !r.started ? pill("Didn't run", "bad") : r.failed ? pill(`${r.failed} failed`, "bad") : r.executed ? pill(`${r.passed} passed`, "good") : pill("No tests ran", "neutral")
          ),
          h("div", { className: "small muted" }, r.started ? `${r.executed} ran · ${r.passed} passed · ${r.failed} failed · ${r.skipped} skipped · ${(r.durationMs / 1000).toFixed(1)}s` : r.error || ""),
          r.started && r.error ? h("div", { className: "small error" }, r.error) : null,
          r.command ? h("div", { className: "small mono muted" }, r.command) : null,
          ...(r.failures || []).map((f) =>
            h("div", { className: "failure" }, h("div", { className: "small" }, h("strong", null, f.name), f.file ? [" — ", fileLink(f.file, f.line)] : null), h("div", { className: "msg" }, f.message))
          )
        )
      )
    );
  }

  function changesView(changes, installs) {
    const hasChanges = changes && changes.length;
    const hasInstalls = installs && installs.length;
    if (!hasChanges && !hasInstalls) return null;
    return h(
      "div",
      null,
      h("strong", null, "Changes"),
      h(
        "ul",
        { className: "plain" },
        ...(installs || []).map((i) =>
          h("li", null, i.applied ? pill("Installed", "info") : pill(i.command ? "Install failed" : "Not installed", "neutral"), " ", h("span", { className: "mono" }, i.packages.join(" ")), ` in ${i.folder === "." ? "the root" : i.folder}`)
        ),
        ...(changes || []).map((c) => h("li", null, c.applied ? pill(c.kind === "create" ? "Created" : "Changed", "info") : pill("Rejected", "neutral"), " ", fileLink(c.path)))
      )
    );
  }

  // A report with a test that checks the bug: offer to save the check as a
  // test case in one of the project's suites (the extension asks which, and
  // only a project lead can). Once the bug has its test case, say so instead.
  function caseOffer(bugId, report) {
    const a = report && report.agent;
    if (!a || !(a.testCase || (a.regressionTests && a.regressionTests.length))) return null;
    const bug = (state.bugs || []).find((b) => b.id === bugId);
    const saved = (state.savedCases || {})[bugId];
    if (saved || (bug && bug.testCaseId)) {
      return h(
        "p",
        { className: "small" },
        "📋 ",
        saved ? `Saved as a draft test case in ${saved.suiteName}. ` : "This bug has a related test case. ",
        link("Open in ServiceDesk4u", () => send({ type: "openCase", bugId }))
      );
    }
    const draft = a.testCase;
    return h(
      "div",
      { className: "case-offer stack" },
      h("p", { className: "small" }, h("strong", null, "Add it to the test suites? "), "Saves this check as a test case testers can run, linked to the bug."),
      draft
        ? h(
            "details",
            null,
            h("summary", { className: "small" }, draft.title),
            h("ol", { className: "plain small" }, ...draft.steps.map((s, i) => h("li", null, `${i + 1}. ${s}`))),
            h("p", { className: "small" }, h("strong", null, "Expected: "), draft.expectedResult)
          )
        : null,
      h(
        "div",
        null,
        h(
          "button",
          { className: "secondary", disabled: state.busy, onclick: () => send({ type: "saveCase", bugId, draft: draft || null, test: (a.regressionTests && a.regressionTests[0]) || null }) },
          "📋 Save as a test case"
        )
      )
    );
  }

  // A run where no test could check the bug (no runner for that code, or it
  // wouldn't start): offer to set one up.
  function setupOffer(run) {
    if (!testsOn() || run.mode === "setup" || !run.result) return null;
    const ranSomething = (run.result.runs || []).some((r) => r.started && r.executed > 0);
    if (ranSomething && run.result.outcome !== "no_tests" && run.result.outcome !== "error") return null;
    return h(
      "div",
      { className: "setup-offer stack" },
      h("p", { className: "small" }, h("strong", null, "No test could check this bug. "), "The agent can set up a test runner for this part of the code (Vitest, Jest…) and write the bug's first test. You approve every install and every file."),
      h(
        "div",
        null,
        h("button", { disabled: state.busy, onclick: () => send({ type: "run", bugId: run.bugId, mode: "setup", instructions: ui.instructions[run.bugId] || "" }) }, "🧪 Set up tests")
      )
    );
  }

  // A report as recorded: the agent's findings, the tests that ran, the changes.
  function reportView(r) {
    if (!r) return null;
    const a = r.agent;
    const kv = [];
    const add = (k, v) => v && kv.push(h("dt", null, k), h("dd", { className: "pre" }, v));
    if (a) {
      add("Reproduction", `${{ confirmed: "Confirmed by a failing test", suspected: "Suspected (not shown by a test)", not_reproduced: "Not reproduced", not_attempted: "Not attempted" }[a.reproduction] || a.reproduction}${a.reproductionDetail ? `. ${a.reproductionDetail}` : ""}`);
      add("Root cause", a.rootCause);
      add("Coverage", a.coverage);
      add("Recommended fix", a.recommendedFix);
      if (a.needsManual) add("Needs a person", a.manualReason || "Yes");
    }
    return h(
      "div",
      { className: "stack" },
      r.warnings && r.warnings.length ? h("ul", { className: "warning-list small" }, ...r.warnings.map((w) => h("li", null, w))) : null,
      a ? h("p", { className: "pre" }, a.summary) : h("p", { className: "muted" }, "No report: the run stopped before the agent finished."),
      kv.length ? h("dl", { className: "kv" }, ...kv) : null,
      a && a.files && a.files.length
        ? h("div", null, h("strong", null, "Relevant code"), h("ul", { className: "plain" }, ...a.files.map((f) => h("li", null, fileLink(f.path, f.line), f.why ? ` — ${f.why}` : ""))))
        : null,
      a && a.flow && a.flow.length ? h("div", null, h("strong", null, "Execution flow"), h("ol", { className: "plain" }, ...a.flow.map((s) => h("li", { className: "small" }, s)))) : null,
      a && a.sideEffects && a.sideEffects.length ? h("div", null, h("strong", null, "Possible side effects"), h("ul", { className: "plain" }, ...a.sideEffects.map((s) => h("li", { className: "small" }, s)))) : null,
      a && a.regressionTests && a.regressionTests.length
        ? h("div", null, h("strong", null, "Tests that check this bug"), h("ul", { className: "plain" }, ...a.regressionTests.map((t) => h("li", null, fileLink(t.path), t.name ? ` — ${t.name}` : ""))))
        : null,
      runsView(r.runs),
      changesView(r.changes, r.installs),
      r.filesRead && r.filesRead.length ? h("details", null, h("summary", { className: "small muted" }, `${r.filesRead.length} files read`), h("ul", { className: "plain small mono" }, ...r.filesRead.map((f) => h("li", null, f)))) : null
    );
  }

  function liveRun(run) {
    if (!run) return null;
    const last = run.events[run.events.length - 1];
    const card = h("div", { className: `card stack ${run.status === "done" ? (["test_failed", "fix_failed", "not_verified", "error"].includes(run.result && run.result.outcome) ? "failure" : "success") : run.status === "error" ? "failure" : ""}` });
    card.append(h("div", { className: "row between" }, h("strong", null, MODE_NAME[run.mode]), run.status === "running" ? pill("Running…", "info") : run.status === "done" ? outcomePill(run.result.outcome) : pill(run.status === "cancelled" ? "Stopped" : "Failed", run.status === "cancelled" ? "neutral" : "bad")));
    if (run.status === "running") {
      card.append(
        h("progress", last ? { max: String(last.maxSteps), value: String(last.n) } : {}),
        last ? h("p", { className: "small" }, h("strong", null, `${ACTION[last.action] || last.action} `), h("span", { className: "mono" }, last.target), h("br"), h("span", { className: "muted" }, last.thought)) : h("p", { className: "small muted" }, "Starting…"),
        h("button", { className: "secondary", onclick: () => send({ type: "cancel" }) }, "Stop")
      );
      card.append(runsView(run.runs) || "", changesView(run.changes, run.installs) || "");
    }
    if (run.message) card.append(h("p", { className: run.status === "error" ? "error" : "muted" }, run.message));
    if (run.status === "done" && run.result) {
      card.append(reportView(run.result));
      const offer = setupOffer(run);
      if (offer) card.append(offer);
      const save = caseOffer(run.bugId, run.result);
      if (save) card.append(save);
      card.append(
        h(
          "p",
          { className: "small muted" },
          run.result.recorded ? "Recorded on the bug in ServiceDesk4u." : `Not recorded in ServiceDesk4u: ${run.result.recordError || "unknown error"}`,
          " · ",
          link("Log", () => send({ type: "showLog" }))
        )
      );
    }
    if (run.events.length) {
      card.append(
        h("details", null, h("summary", { className: "small muted" }, `Steps (${run.events.length})`), h("ol", { className: "events small" }, ...run.events.map((e) => h("li", null, h("span", { className: "action" }, `${ACTION[e.action] || e.action} `), h("span", { className: "mono" }, e.target), h("div", { className: "muted" }, e.thought)))))
      );
    }
    return card;
  }

  function historyView(bugId) {
    const hst = state.history && state.history.bugId === bugId ? state.history : null;
    if (!hst) return null;
    const rows = hst.rows || [];
    return h(
      "div",
      { className: "stack history" },
      h("div", { className: "section-title" }, "History", pill(`${rows.length}`, "neutral")),
      hst.loading && !rows.length ? h("p", { className: "muted small" }, "Loading…") : null,
      hst.error ? h("p", { className: "error small" }, hst.error) : null,
      !hst.loading && !hst.error && !rows.length ? h("p", { className: "muted small" }, "Nobody has run the agent on this bug yet.") : null,
      ...rows.map((r) =>
        h(
          "details",
          null,
          h(
            "summary",
            null,
            h("div", { className: "row between" }, h("span", null, h("strong", null, MODE_NAME[r.kind] || r.kind), h("span", { className: "muted small" }, ` · ${ago(r.createdAt)}${r.user ? ` · ${r.user.name}` : ""}`)), outcomePill(r.outcome)),
            r.summary ? h("div", { className: "small muted" }, r.summary.length > 160 ? `${r.summary.slice(0, 160)}…` : r.summary) : null
          ),
          h("div", { className: "stack pad-top" }, reportView(r.report), caseOffer(bugId, r.report), h("p", { className: "small muted" }, [r.repository, r.branch, r.commitHash ? r.commitHash.slice(0, 8) : null, r.toolVersion].filter(Boolean).join(" · ")))
        )
      )
    );
  }

  // "Mark as fixed" for an unresolved bug. It's the main button once a fix or
  // verification showed the fix works; with tests off, once a fix was applied
  // (the developer approved its diff). Otherwise it says there's no fix yet.
  function markFixedRow(bug, run) {
    if (!UNRESOLVED.includes(bug.status)) return null;
    const c = checksOf(bug.id);
    const latest = newest(c.fix, c.verify);
    const verified = latest && (latest.outcome === "fix_verified" || latest.outcome === "verified" || (!testsOn() && latest.outcome === "fix_applied"));
    const marking = (state.marking || []).includes(bug.id);
    const running = run && run.status === "running";
    return h(
      "div",
      { className: "row between mark-fixed" },
      h(
        "span",
        { className: "small muted" },
        verified ? `${label(latest.outcome)} ${ago(latest.createdAt)}. Ready to mark as fixed.` : testsOn() ? "No test has shown a fix works yet." : "Apply a fix and review it, then mark the bug as fixed."
      ),
      h(
        "button",
        {
          className: verified ? "" : "secondary",
          disabled: marking || running,
          title: running ? "Wait for the agent to finish." : `Move ${bug.referenceCode} to Fixed in ServiceDesk4u, for ${bug.reportedBy ? bug.reportedBy.name : "the reporter"} to confirm`,
          onclick: () => send({ type: "markFixed", bugId: bug.id }),
        },
        marking ? "Marking…" : "Mark as fixed"
      )
    );
  }

  function detail(bug) {
    const run = state.runs[bug.id];
    const busy = state.busy;
    const otherBusy = busy && !(run && run.status === "running");
    const instructions = h("textarea", {
      rows: "2",
      placeholder: "Instructions for the agent (optional), e.g. “the fix must keep the old API”",
      value: ui.instructions[bug.id] || "",
      oninput: (e) => ((ui.instructions[bug.id] = e.target.value), persist()),
    });
    const kv = [];
    const add = (k, v) => v && kv.push(h("dt", null, k), h("dd", { className: "pre" }, v));
    add("Priority", bug.priority);
    add("Reported", `${date(bug.createdAt)}${bug.reportedBy ? ` by ${bug.reportedBy.name}` : ""}`);
    add("Assigned", bug.assignedTo ? bug.assignedTo.name : "Nobody");
    add("Environment", bug.environment);
    add("Expected", bug.expectedBehavior);
    add("Actual", bug.actualBehavior);
    return h(
      "div",
      { className: "stack" },
      h("div", { className: "row between" }, link("← All bugs", () => send({ type: "select", bugId: null })), link("Open in ServiceDesk4u", () => send({ type: "openBug", bugId: bug.id }))),
      h("div", { className: "row between" }, h("strong", null, `${bug.referenceCode}: ${bug.title}`), pill(bug.severity, severityTone(bug.severity))),
      h("div", { className: "badges" }, pill(bug.status, statusTone(bug.status)), ...bugBadges(bug)),
      markFixedRow(bug, run),
      h("div", { className: "row between mark-fixed" }, h("span", { className: "small muted" }, "Hand it to your own AI coding agent (Claude Code, Cursor, Copilot…)."), h("button", { className: "secondary", title: "Builds the prompt on this machine, with the bug's details and what the bug agent found. Nothing is sent anywhere.", onclick: () => send({ type: "aiPrompt", bugId: bug.id }) }, "Generate AI fix prompt")),
      h("p", { className: "pre small" }, bug.description),
      bug.stepsToReproduce && bug.stepsToReproduce.length ? h("div", null, h("strong", { className: "small" }, "Steps to reproduce"), h("ol", { className: "plain small" }, ...bug.stepsToReproduce.map((s) => h("li", null, s)))) : null,
      kv.length ? h("dl", { className: "kv" }, ...kv) : null,
      h("hr"),
      h("div", { className: "modes" }, ...enabledModes().map((m) => h("button", { className: m.mode === "investigate" ? "" : "secondary", disabled: busy, title: m.hint, onclick: () => send({ type: "run", bugId: bug.id, mode: m.mode, instructions: ui.instructions[bug.id] || "" }) }, m.label, h("span", { className: "hint" }, m.hint)))),
      instructions,
      otherBusy ? h("p", { className: "small muted" }, "Another bug run is in progress.") : null,
      testsOn() && state.runners && state.runners.length ? h("p", { className: "small muted" }, `Test runners: ${state.runners.map((r) => r.id).join(", ")}`) : null,
      liveRun(run),
      historyView(bug.id)
    );
  }

  function render() {
    if (!state) return;
    // Keep focus and the cursor in a text field across re-renders.
    const active = document.activeElement;
    const focusId = active && active.id;
    const sel = active && "selectionStart" in active ? [active.selectionStart, active.selectionEnd] : null;
    app.replaceChildren();
    if (!state.signedIn) {
      app.append(signedOut());
      return;
    }
    app.append(header());
    const bug = state.selectedBugId && state.bugs.find((b) => b.id === state.selectedBugId);
    if (bug) {
      app.append(detail(bug));
    } else {
      app.append(
        h("div", { className: "stack" }, summary(), filters(), batchCard(), h("div", { className: "section-title" }, "Bug reports", h("span", { className: "small muted", id: "bug-count" })), h("div", { className: "stack", id: "bug-list" }))
      );
      renderList();
    }
    if (focusId) {
      const el = document.getElementById(focusId);
      if (el) {
        el.focus();
        if (sel && "setSelectionRange" in el) el.setSelectionRange(sel[0], sel[1]);
      }
    }
  }

  window.addEventListener("message", (e) => {
    if (e.data && e.data.type === "state") {
      state = e.data;
      render();
    }
  });
  send({ type: "ready" });
})();
