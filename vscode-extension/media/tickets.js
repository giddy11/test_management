// media/tickets.js — the Tickets view (code diagnosis of customer tickets).
// Plain DOM, no framework. Everything from the server or the model goes in
// through textContent or attributes, never innerHTML. No inline styles (the
// CSP forbids them): look and colour come from classes.
(function () {
  const vscode = acquireVsCodeApi();
  const app = document.getElementById("app");
  const saved = vscode.getState() || {};
  const ui = {
    search: saved.search || "",
    status: saved.status || "open",
    diagnosis: saved.diagnosis || "",
    sort: saved.sort || "newest",
    instructions: saved.instructions || {},
    // The reply as the developer edited it, per ticket (until sent).
    replies: saved.replies || {},
  };
  let state = null;

  const send = (msg) => vscode.postMessage(msg);
  const persist = () => vscode.setState(ui);

  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "className") el.setAttribute("class", v);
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
  const pill = (text, tone, title) => h("span", { className: `pill ${tone || "neutral"}`, title }, text);

  const OPEN = ["logged", "acknowledged", "assigned", "investigating"];
  const DIAGNOSIS_TONE = { bug: "bad", works_as_designed: "good", configuration: "info", feature_gap: "warn", needs_info: "neutral" };
  const DIAGNOSIS_ICON = { bug: "🐞", works_as_designed: "✅", configuration: "⚙️", feature_gap: "✨", needs_info: "❓" };
  const CONFIDENCE = { high: ["Sure", "good"], medium: ["Fairly sure", "info"], low: ["Unsure", "warn"] };
  const TYPE = { bug: "Bug", feature_request: "Feature request", complaint: "Complaint" };
  const NEXT = {
    create_bug: "File it as a bug",
    link_existing: "Link it to the known ticket",
    create_feature_request: "File it as a feature request",
    reply: "Reply — that's enough",
    ask_customer: "Ask the customer for more",
  };
  const ACTION = { list_dir: "Looking at", read_file: "Reading", grep: "Searching", view_attachment: "Opening", report: "Writing the diagnosis" };
  const KIND = { bug: "Bug", feature_request: "Feature request", feedback: "Ticket" };

  const statusLabel = (st) => (state.statusLabels && state.statusLabels[st]) || st;
  const diagnosisLabel = (d) => (state.diagnosisLabels && state.diagnosisLabels[d]) || d;
  const nextStatus = (st) => {
    const order = state.statusOrder || [];
    return order[order.indexOf(st) + 1] || null;
  };

  function ago(iso) {
    if (!iso) return "";
    const sec = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
    if (sec < 60) return "just now";
    if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
    if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
    if (sec < 30 * 86400) return `${Math.floor(sec / 86400)}d ago`;
    return new Date(iso).toLocaleDateString();
  }
  const envBadge = () => (state.environment === "test" ? h("span", { className: "env-test", title: "Using the test environment" }, "TEST") : null);
  const diagnosisPill = (d) => pill(`${DIAGNOSIS_ICON[d] || ""} ${diagnosisLabel(d)}`.trim(), DIAGNOSIS_TONE[d]);

  // ── data ───────────────────────────────────────────────────────────────────

  const latestOf = (id) => (state.latest && state.latest[id]) || null;
  const fixedOf = (id) => (state.fixed && state.fixed[id]) || null;

  function filtered() {
    const q = ui.search.trim().toLowerCase();
    const list = state.tickets.filter((t) => {
      if (ui.status === "open" && !OPEN.includes(t.status)) return false;
      if (ui.status && ui.status !== "open" && ui.status !== "all" && t.status !== ui.status) return false;
      const d = latestOf(t.id);
      if (ui.diagnosis === "undiagnosed" && d) return false;
      if (ui.diagnosis === "known" && !(d && d.match)) return false;
      if (ui.diagnosis === "fixed" && !fixedOf(t.id)) return false;
      if (ui.diagnosis && !["undiagnosed", "known", "fixed"].includes(ui.diagnosis) && (!d || d.diagnosis !== ui.diagnosis)) return false;
      if (!q) return true;
      return [t.ticketCode, t.title, t.description, t.suiteName || "", t.clientCompanyName || "", d ? d.summary : "", d && d.match ? d.match.referenceCode : ""].join(" ").toLowerCase().includes(q);
    });
    const time = (t) => new Date(t.createdAt).getTime();
    list.sort((a, b) => (ui.sort === "oldest" ? time(a) - time(b) : time(b) - time(a)));
    return list;
  }

  // What to show for a ticket: this session's run, else the latest record.
  function diagnosisOf(id) {
    const run = state.runs[id];
    if (run && run.result && run.result.agent) return { agent: run.result.agent, matched: run.result.matched || [], live: run.result };
    const hist = state.history && state.history.ticketId === id ? state.history.rows : [];
    const row = hist[0];
    if (!row || !row.report || !row.report.agent) return null;
    const why = {};
    for (const m of row.report.agent.matches || []) why[m.code.toUpperCase()] = m.why;
    return { agent: row.report.agent, matched: (row.report.matched || []).map((k) => ({ ...k, why: why[k.referenceCode.toUpperCase()] || "" })), row };
  }

  // ── views ──────────────────────────────────────────────────────────────────

  function signedOut() {
    return h(
      "div",
      { className: "stack" },
      h("p", null, "See your project's customer tickets, and let the agent check each one against your code: is it a bug, how the product works, a setup problem or a missing feature — with the reply drafted for you."),
      h("button", { onclick: () => send({ type: "signIn" }) }, "Sign in to ServiceDesk4u")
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
      h("div", { className: "row between" }, h("strong", null, envBadge(), "Tickets"), pill("Connected", "good", state.email ? `Signed in as ${state.email}` : "")),
      h("div", { className: "row" }, projects, h("button", { className: "secondary icon", title: "Refresh", onclick: () => send({ type: "refresh" }), disabled: state.loading }, "↻")),
      folders,
      !state.folders.length ? h("p", { className: "error small" }, "Open the product's code folder in VS Code: the agent checks tickets against it.") : null
    );
  }

  function summary() {
    const all = state.tickets;
    const open = all.filter((t) => OPEN.includes(t.status));
    const diagnosed = open.filter((t) => latestOf(t.id));
    const count = (fn) => diagnosed.filter((t) => fn(latestOf(t.id))).length;
    const fixed = open.filter((t) => fixedOf(t.id)).length;
    const stats = [
      ["Open", open.length, ""],
      ["Diagnosed", diagnosed.length, ""],
      ["Bugs", count((d) => d.diagnosis === "bug"), "bug"],
      ["Answer now", count((d) => d.diagnosis === "works_as_designed" || d.diagnosis === "configuration"), "works_as_designed"],
      ["Missing features", count((d) => d.diagnosis === "feature_gap"), "feature_gap"],
      ["Need info", count((d) => d.diagnosis === "needs_info"), "needs_info"],
      ["Known problems", count((d) => Boolean(d.match)), "known"],
      ["Fix shipped", fixed, "fixed"],
    ];
    return h(
      "div",
      { className: "card stack" },
      h("div", { className: "row between" }, h("span", { className: "small" }, state.loading ? "Fetching tickets…" : `${all.length} ticket${all.length === 1 ? "" : "s"} fetched`), pill(`${open.length} open`, open.length ? "info" : "good")),
      state.loading ? h("progress") : null,
      h(
        "div",
        { className: "stats" },
        ...stats.map(([l, n, filter]) =>
          h(
            filter ? "button" : "div",
            {
              className: `stat${filter ? " stat-button" : ""}${filter && ui.diagnosis === filter ? " active" : ""}`,
              title: filter ? `Show only: ${l}` : undefined,
              onclick: filter ? () => ((ui.diagnosis = ui.diagnosis === filter ? "" : filter), (ui.status = "open"), persist(), render()) : undefined,
            },
            h("div", { className: "n" }, n),
            h("div", { className: "l" }, l)
          )
        )
      ),
      fixed ? h("p", { className: "small fixed-note" }, `🎉 ${fixed} open ticket${fixed === 1 ? " is" : "s are"} waiting on a bug that's now fixed — let ${fixed === 1 ? "that customer" : "those customers"} know.`) : null
    );
  }

  function filters() {
    const search = h("input", {
      type: "search",
      id: "tk-search",
      placeholder: "Search tickets…",
      value: ui.search,
      oninput: (e) => {
        ui.search = e.target.value;
        persist();
        renderList();
      },
    });
    const select = (key, label, options) =>
      h("select", { "aria-label": label, onchange: (e) => ((ui[key] = e.target.value), persist(), render()) }, ...options.map(([v, l]) => h("option", { value: v, selected: ui[key] === v }, l)));
    return h(
      "div",
      { className: "stack" },
      search,
      h(
        "div",
        { className: "filters three" },
        select("status", "Status", [["open", "Open"], ["all", "All statuses"], ...(state.statusOrder || []).map((s) => [s, statusLabel(s)])]),
        select("diagnosis", "Diagnosis", [
          ["", "Any diagnosis"],
          ["undiagnosed", "Not diagnosed"],
          ["bug", "Bugs"],
          ["works_as_designed", "Works as designed"],
          ["configuration", "Setup or data"],
          ["feature_gap", "Missing features"],
          ["needs_info", "Needs more info"],
          ["known", "Known problems"],
          ["fixed", "Fix shipped"],
        ]),
        select("sort", "Sort", [["newest", "Newest first"], ["oldest", "Oldest first"]])
      )
    );
  }

  function batchCard() {
    const b = state.batch;
    const list = filtered();
    const todo = list.filter((t) => !latestOf(t.id) && OPEN.includes(t.status));
    if (b && b.status === "running") {
      return h(
        "div",
        { className: "card stack" },
        h("div", { className: "section-title" }, "Triage the queue", pill("Code diagnosis", "info")),
        h("p", { className: "small" }, `Diagnosing ${b.done + 1} of ${b.total}: ${b.current}`),
        h("progress", { max: String(b.total), value: String(b.done) }),
        h("button", { className: "secondary", onclick: () => send({ type: "cancel" }) }, "Stop")
      );
    }
    return h(
      "div",
      { className: "card stack" },
      h("div", { className: "section-title" }, "Triage the queue", pill("Code diagnosis", "info")),
      h(
        "button",
        { disabled: !todo.length || state.busy, onclick: () => send({ type: "diagnoseAll", ticketIds: todo.map((t) => t.id) }), title: "Checks each open ticket in the list against the code, one at a time. Changes nothing; nobody is emailed." },
        todo.length ? `Diagnose all not yet diagnosed (${todo.length})` : "Every open ticket shown is diagnosed"
      ),
      b
        ? h("p", { className: "small muted" }, `${b.status === "cancelled" ? "Stopped after" : "Last run:"} ${b.done} of ${b.total}.`)
        : h("p", { className: "small muted" }, "Sorts the queue into bugs, questions you can answer now, missing features and tickets that need more information.")
    );
  }

  function ticketCard(t) {
    const d = latestOf(t.id);
    const run = state.runs[t.id];
    const running = run && run.status === "running";
    const fixed = fixedOf(t.id);
    return h(
      "div",
      { className: `card bug ticket${running ? " running" : ""}`, onclick: () => send({ type: "select", ticketId: t.id }), tabindex: "0", onkeydown: (e) => e.key === "Enter" && send({ type: "select", ticketId: t.id }) },
      h("div", { className: "title" }, `${t.ticketCode}: ${t.title}`),
      h("div", { className: "small muted" }, [statusLabel(t.status), TYPE[t.type] || t.type, t.clientCompanyName ? `via ${t.clientCompanyName} IT` : null, t.channel === "whatsapp" ? "via WhatsApp" : null, ago(t.createdAt)].filter(Boolean).join(" · ")),
      d ? h("div", { className: "small headline" }, d.summary) : h("div", { className: "small muted clamp" }, t.description),
      h(
        "div",
        { className: "badges" },
        running ? pill("Diagnosing…", "info") : null,
        d ? diagnosisPill(d.diagnosis) : pill("Not diagnosed", "neutral"),
        d && CONFIDENCE[d.confidence] && d.confidence !== "high" ? pill(CONFIDENCE[d.confidence][0], CONFIDENCE[d.confidence][1], "How sure the agent was") : null,
        d && d.match ? pill(`Known: ${d.match.referenceCode}`, "warn", "Matches a ticket the team already has") : null,
        fixed ? pill(`Fixed: ${fixed.referenceCode}`, "good", "The bug behind this ticket is fixed — tell the customer") : null,
        t.reopenReason ? pill("Reopened", "bad", "The customer said it isn't fixed") : null
      ),
      h(
        "div",
        { className: "actions" },
        h("button", { className: d ? "secondary" : "", disabled: state.busy, onclick: (e) => (e.stopPropagation(), send({ type: "diagnose", ticketId: t.id, instructions: "" })) }, d ? "Diagnose again" : "Diagnose"),
        h("button", { className: "secondary", onclick: (e) => (e.stopPropagation(), send({ type: "select", ticketId: t.id })) }, d ? "Reply…" : "More…")
      )
    );
  }

  function renderList() {
    const holder = document.getElementById("tk-list");
    if (!holder) return;
    holder.replaceChildren();
    const list = filtered();
    if (state.error) holder.append(h("p", { className: "error" }, state.error));
    else if (!state.loading && !state.tickets.length) holder.append(h("p", { className: "muted" }, "This project has no tickets yet."));
    else if (!state.loading && !list.length) holder.append(h("p", { className: "muted" }, "No tickets match these filters."));
    for (const t of list) holder.append(ticketCard(t));
    const count = document.getElementById("tk-count");
    if (count) count.textContent = `${list.length} shown`;
  }

  // ── one ticket ─────────────────────────────────────────────────────────────

  const fileLink = (p, line) => link(`${p}${line ? `:${line}` : ""}`, () => send({ type: "openFile", path: p, line }), { className: "file", title: "Open in the editor" });

  function liveRun(run) {
    if (!run) return null;
    if (run.status === "running") {
      const last = run.events[run.events.length - 1];
      return h(
        "div",
        { className: "card stack" },
        h("div", { className: "row between" }, h("strong", null, "Diagnosing…"), h("button", { className: "secondary", onclick: () => send({ type: "cancel" }) }, "Stop")),
        last ? h("progress", { max: String(last.maxSteps), value: String(last.n) }) : h("progress"),
        h("ol", { className: "events small" }, ...run.events.slice(-12).map((e) => h("li", null, h("span", { className: "action" }, ACTION[e.action] || e.action), e.target ? [" ", h("span", { className: "mono" }, e.target)] : null, h("div", { className: "muted" }, e.thought))))
      );
    }
    if (run.status === "error" || run.status === "cancelled") return h("p", { className: run.status === "error" ? "error small" : "muted small" }, run.message || "");
    return null;
  }

  function section(title, ...body) {
    const items = body.flat().filter(Boolean);
    if (!items.length) return null;
    return h("div", { className: "stack tight" }, h("div", { className: "section-title" }, title), ...items);
  }

  function replyText(t, d) {
    if (ui.replies[t.id] !== undefined) return ui.replies[t.id];
    return (d && d.agent.customerReply) || t.adminResponse || "";
  }
  function setReply(t, text) {
    ui.replies[t.id] = text;
    persist();
    render();
  }

  // The reply box and what can be done with it.
  function replyCard(t, d) {
    const acting = (state.acting || []).includes(t.id);
    const next = nextStatus(t.status);
    const to = t.escalatedAt ? `${t.clientCompanyName || "the client company"}'s IT supporter` : "the customer";
    const box = h("textarea", {
      id: `tk-reply-${t.id}`,
      rows: "7",
      maxlength: "3000",
      placeholder: `What to tell ${to}…`,
      value: replyText(t, d),
      oninput: (e) => ((ui.replies[t.id] = e.target.value), persist()),
    });
    const current = () => box.value;
    const edited = ui.replies[t.id] !== undefined && d && ui.replies[t.id] !== d.agent.customerReply;
    return h(
      "div",
      { className: "card stack reply-card" },
      h("div", { className: "row between" }, h("strong", null, `✉️ Reply to ${to}`), edited ? link("Use the agent's draft", () => (delete ui.replies[t.id], persist(), render())) : null),
      box,
      d && d.agent.missingInfo && d.agent.missingInfo.length
        ? link(`Add the ${d.agent.missingInfo.length} question${d.agent.missingInfo.length === 1 ? "" : "s"} to ask`, () =>
            setReply(t, `${current().trim()}\n\nTo help us look into this, could you tell us:\n${d.agent.missingInfo.map((q) => `- ${q}`).join("\n")}`.trim())
          )
        : null,
      d && d.agent.workaround && !current().includes(d.agent.workaround) ? link("Add the workaround", () => setReply(t, `${current().trim()}\n\nIn the meantime: ${d.agent.workaround}`.trim())) : null,
      h(
        "div",
        { className: "row wrap" },
        next
          ? h("button", { disabled: acting, onclick: () => send({ type: "advance", ticketId: t.id, text: current() }), title: `Moves the ticket to ${statusLabel(next)}; ${to} is emailed with this reply` }, `Move to ${statusLabel(next)} & email`)
          : null,
        h("button", { className: "secondary", disabled: acting, onclick: () => send({ type: "saveReply", ticketId: t.id, text: current() }), title: "Saves it as the team's response without moving the ticket on (no email now)" }, "Save response"),
        h("button", { className: "secondary", onclick: () => send({ type: "copy", text: current() }) }, "Copy")
      ),
      h("p", { className: "small muted" }, next ? `Moving it on emails ${to}. Saving doesn't; ${t.escalatedAt ? "they" : "the customer"} can see the response${t.escalatedAt ? "" : " on their ticket page"}.` : "This ticket is closed.")
    );
  }

  function nextStepCard(t, d) {
    const r = d.agent;
    const acting = (state.acting || []).includes(t.id);
    const items = [];
    for (const m of d.matched) {
      items.push(
        h(
          "div",
          { className: "stack tight" },
          h("div", { className: "small" }, pill(KIND[m.type], m.type === "bug" ? "bad" : "warn"), " ", link(`${m.referenceCode}: ${m.title}`, () => send({ type: "openLinked", linkType: m.type, id: m.id })), " ", h("span", { className: "muted" }, `(${m.status})`)),
          m.why ? h("div", { className: "small muted" }, m.why) : null,
          h("button", { className: r.nextStep === "link_existing" ? "" : "secondary", disabled: acting, onclick: () => send({ type: "linkMatch", ticketId: t.id, matchId: m.id }), title: "Record this ticket as another report of it — nobody is emailed" }, `Link as another report of ${m.referenceCode}`)
        )
      );
    }
    if (r.bugDraft) {
      items.push(
        h(
          "details",
          { className: "draft" },
          h("summary", null, `Bug draft: ${r.bugDraft.title} (${r.bugDraft.severity}, ${r.bugDraft.priority})`),
          h("p", { className: "small pre" }, r.bugDraft.description),
          r.bugDraft.stepsToReproduce.length ? h("ol", { className: "small" }, ...r.bugDraft.stepsToReproduce.map((s) => h("li", null, s))) : null,
          r.bugDraft.expectedBehavior ? h("p", { className: "small" }, h("strong", null, "Expected: "), r.bugDraft.expectedBehavior) : null,
          r.bugDraft.actualBehavior ? h("p", { className: "small" }, h("strong", null, "Actual: "), r.bugDraft.actualBehavior) : null
        ),
        h("button", { className: r.nextStep === "create_bug" ? "" : "secondary", disabled: acting, onclick: () => send({ type: "fileBug", ticketId: t.id }), title: "Files the bug in ServiceDesk4u, linked to this ticket" }, "File this bug")
      );
    }
    if (r.featureDraft) {
      items.push(
        h("details", { className: "draft" }, h("summary", null, `Feature request draft: ${r.featureDraft.title}`), h("p", { className: "small pre" }, r.featureDraft.description)),
        h("button", { className: r.nextStep === "create_feature_request" ? "" : "secondary", disabled: acting, onclick: () => send({ type: "fileFeature", ticketId: t.id }), title: "Files the feature request in ServiceDesk4u, linked to this ticket" }, "File this feature request")
      );
    }
    return h("div", { className: "card stack" }, h("div", { className: "section-title" }, "Next step", pill(NEXT[r.nextStep] || r.nextStep, "info")), ...items);
  }

  function linksView(t) {
    const l = state.links && state.links.ticketId === t.id ? state.links : null;
    if (!l || (!l.rows.length && !l.loading)) return null;
    return section(
      "Linked tickets",
      l.loading && !l.rows.length ? h("p", { className: "small muted" }, "Loading…") : null,
      l.rows.length
        ? h(
            "ul",
            { className: "plain small" },
            ...l.rows.map((x) => h("li", null, pill(KIND[x.type] || x.type, "neutral"), " ", link(`${x.referenceCode}: ${x.title}`, () => send({ type: "openLinked", linkType: x.type, id: x.id })), " ", h("span", { className: "muted" }, `— ${x.status}${x.repeatOf ? " · this ticket is a repeat of it" : ""}`)))
          )
        : null
    );
  }

  function fixedBanner(t) {
    const f = fixedOf(t.id);
    if (!f) return null;
    return h(
      "div",
      { className: "card fixed-banner stack tight" },
      h("strong", null, `🎉 ${f.referenceCode} is ${f.status}`),
      h("div", { className: "small" }, "The bug behind this ticket has been fixed. Let the customer know."),
      h("button", { onclick: () => setReply(t, state.fixedReply) }, "Use the “it's fixed” reply")
    );
  }

  function diagnosisView(t, d) {
    const r = d.agent;
    const live = d.live;
    const conf = CONFIDENCE[r.confidence] || ["", "neutral"];
    return h(
      "div",
      { className: "stack" },
      h(
        "div",
        { className: `card verdict-card diag-${r.diagnosis}` },
        h("div", { className: "badges" }, diagnosisPill(r.diagnosis), pill(conf[0], conf[1], "How sure the agent was")),
        h("strong", { className: "headline-big" }, r.headline),
        h("p", { className: "small pre" }, r.summary)
      ),
      fixedBanner(t),
      replyCard(t, d),
      nextStepCard(t, d),
      section("Cause", r.cause ? h("p", { className: "small pre" }, r.cause) : null),
      section("Evidence in the code", r.evidence.length ? h("ul", { className: "plain small" }, ...r.evidence.map((x) => h("li", null, fileLink(x.path, x.line), x.what ? ` — ${x.what}` : ""))) : null),
      section("Workaround", r.workaround ? h("p", { className: "small pre" }, r.workaround) : null),
      section("To ask the customer", r.missingInfo.length ? h("ul", { className: "plain small" }, ...r.missingInfo.map((x) => h("li", null, x))) : null),
      live && live.warnings && live.warnings.length ? h("ul", { className: "warning-list small" }, ...live.warnings.map((w) => h("li", null, w))) : null,
      live
        ? h("p", { className: "small muted" }, `${live.steps} steps · ${live.filesRead} files read · ${live.creditsCharged.toLocaleString("en-US")} tokens · ${live.recorded ? "Recorded in ServiceDesk4u" : live.recordError ? `Not recorded: ${live.recordError}` : "Recording…"}`)
        : d.row
          ? h("p", { className: "small muted" }, `Diagnosed ${ago(d.row.createdAt)}${d.row.user ? ` by ${d.row.user.name}` : ""}${d.row.branch ? ` on ${d.row.branch}` : ""}`)
          : null
    );
  }

  function historyView(id) {
    const hst = state.history && state.history.ticketId === id ? state.history : null;
    if (!hst || hst.rows.length < 2) return null;
    return h(
      "div",
      { className: "stack tight history" },
      h("div", { className: "section-title" }, "Earlier diagnoses"),
      ...hst.rows.slice(1, 8).map((r) => h("div", { className: "small row between" }, h("span", null, `${ago(r.createdAt)}${r.user ? ` · ${r.user.name}` : ""}`), diagnosisPill(r.diagnosis)))
    );
  }

  function detail(t) {
    const run = state.runs[t.id];
    const running = run && run.status === "running";
    const d = diagnosisOf(t.id);
    const hst = state.history && state.history.ticketId === t.id ? state.history : null;
    const instructions = h("textarea", {
      id: `tk-instr-${t.id}`,
      rows: "2",
      placeholder: "Context for the agent (optional), e.g. “this customer is on the old plan”",
      value: ui.instructions[t.id] || "",
      oninput: (e) => ((ui.instructions[t.id] = e.target.value), persist()),
    });
    return h(
      "div",
      { className: "stack" },
      h("div", { className: "row between" }, link("← All tickets", () => send({ type: "select", ticketId: null })), link("Open in ServiceDesk4u", () => send({ type: "openTicket", ticketId: t.id }))),
      h("strong", null, `${t.ticketCode}: ${t.title}`),
      h(
        "div",
        { className: "badges" },
        pill(statusLabel(t.status), "neutral"),
        pill(TYPE[t.type] || t.type, "neutral", "What the customer filed it as"),
        t.severity ? pill(`${t.severity} severity`, t.severity === "critical" || t.severity === "high" ? "bad" : "neutral") : null,
        t.suiteName ? pill(t.suiteName, "neutral") : null,
        t.clientCompanyName ? pill(`via ${t.clientCompanyName} IT`, "info") : null,
        t.channel === "whatsapp" ? pill("via WhatsApp", "info") : null,
        t.attachments.length ? pill(`📎 ${t.attachments.length}`, "neutral", "Screenshots (the agent can't see them)") : null
      ),
      h("p", { className: "pre small" }, t.description),
      t.reopenReason ? h("p", { className: "small error pre" }, `Reopened — the customer said: ${t.reopenReason}`) : null,
      t.adminResponse ? h("p", { className: "small muted pre" }, `Team's response so far: ${t.adminResponse}`) : null,
      h("div", { className: "small muted" }, `From ${t.submitterName || "a customer"} · ${ago(t.createdAt)}${t.assignees.length ? ` · assigned to ${t.assignees.map((a) => a.name).join(", ")}` : ""}`),
      h("hr"),
      instructions,
      h(
        "button",
        { disabled: state.busy, onclick: () => send({ type: "diagnose", ticketId: t.id, instructions: ui.instructions[t.id] || "" }), title: "The agent checks the ticket against your code (read-only). The customer's contact details aren't sent." },
        running ? "Diagnosing…" : d ? "Diagnose again" : "Diagnose with the code"
      ),
      state.busy && !running ? h("p", { className: "small muted" }, "Another diagnosis is in progress.") : null,
      h("div", { className: "row between mark-fixed" }, h("span", { className: "small muted" }, "Hand it to your own AI coding agent (Claude Code, Cursor, Copilot…)."), h("button", { className: "secondary", title: "Builds the prompt on this machine, with the ticket's details and the diagnosis. The customer's name and contact details aren't included. Nothing is sent anywhere.", onclick: () => send({ type: "aiPrompt", ticketId: t.id }) }, "Generate AI prompt")),
      liveRun(run),
      d
        ? diagnosisView(t, d)
        : hst && hst.loading
          ? h("p", { className: "small muted" }, "Loading the latest diagnosis…")
          : !running
            ? h("div", { className: "stack" }, fixedBanner(t), h("p", { className: "small muted" }, "Not diagnosed yet. The agent will work out whether this is a bug, how the product works, a setup problem or a missing feature — and draft the reply."), fixedOf(t.id) ? replyCard(t, null) : null)
            : null,
      linksView(t),
      historyView(t.id)
    );
  }

  function render() {
    if (!state) return;
    const active = document.activeElement;
    const focusId = active && active.id;
    const sel = active && "selectionStart" in active ? [active.selectionStart, active.selectionEnd] : null;
    app.replaceChildren();
    if (!state.signedIn) {
      app.append(signedOut());
      return;
    }
    app.append(header());
    const t = state.selectedId && state.tickets.find((x) => x.id === state.selectedId);
    if (t) app.append(detail(t));
    else {
      app.append(h("div", { className: "stack" }, summary(), filters(), batchCard(), h("div", { className: "section-title" }, "Tickets", h("span", { className: "small muted", id: "tk-count" })), h("div", { className: "stack", id: "tk-list" })));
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
