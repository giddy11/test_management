// media/features.js — the Feature requests view (Feature Fit). Plain DOM, no
// framework. Everything from the server or the model goes in through
// textContent or attributes, never innerHTML. No inline styles (the CSP
// forbids them): sizes and colours come from classes in features.css.
(function () {
  const vscode = acquireVsCodeApi();
  const app = document.getElementById("app");
  const saved = vscode.getState() || {};
  const ui = {
    search: saved.search || "",
    status: saved.status || "open",
    verdict: saved.verdict || "",
    sort: saved.sort || "score",
    view: saved.view || "list",
    instructions: saved.instructions || {},
  };
  let state = null;

  const send = (msg) => vscode.postMessage(msg);
  const persist = () => vscode.setState(ui);

  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    setAttrs(el, attrs);
    append(el, children);
    return el;
  }
  const SVG_NS = "http://www.w3.org/2000/svg";
  function s(tag, attrs, ...children) {
    const el = document.createElementNS(SVG_NS, tag);
    setAttrs(el, attrs);
    append(el, children);
    return el;
  }
  function setAttrs(el, attrs) {
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "className") el.setAttribute("class", v);
      else if (k === "value") el.value = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
  }
  function append(el, children) {
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
  }
  const link = (text, onclick, attrs) => h("a", { href: "#", ...(attrs || {}), onclick: (e) => (e.preventDefault(), e.stopPropagation(), onclick()) }, text);
  const pill = (text, tone, title) => h("span", { className: `pill ${tone || "neutral"}`, title }, text);

  const OPEN = ["new", "under_review", "planned"];
  const DIMENSIONS = [
    ["value", "Value", "How much it helps the people using the product"],
    ["fit", "Product fit", "How well it fits what the product is for"],
    ["ease", "Ease", "How small the work is in this codebase"],
    ["safety", "Safety", "How little it can break"],
    ["reuse", "Reuse", "How much existing code it builds on"],
    ["clarity", "Clarity", "How clear the request is to build"],
  ];
  const VERDICT_TONE = { build_now: "good", worth_it: "info", maybe_later: "warn", not_now: "neutral", needs_info: "warn" };
  const QUADRANT_TONE = { quick_win: "good", big_bet: "info", fill_in: "neutral", money_pit: "bad" };
  const RELATION = { duplicate: "Duplicate", builds_on: "Builds on", unlocks: "Unlocks", conflicts: "Conflicts with" };
  const ACTION = { list_dir: "Looking at", read_file: "Reading", grep: "Searching", view_attachment: "Opening", report: "Writing the analysis" };

  const verdictLabel = (v) => (state.verdictLabels && state.verdictLabels[v]) || v;
  const quadrantLabel = (q) => (state.quadrantLabels && state.quadrantLabels[q]) || q;
  const statusLabel = (st) => (state.statusLabels && state.statusLabels[st]) || st;
  const scoreTone = (n) => (n >= 80 ? "good" : n >= 65 ? "info" : n >= 45 ? "warn" : "low");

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

  // A ring that fills to the score (0–100). pathLength=100 makes the dash the score.
  function ring(score, size) {
    const big = size === "big";
    const tone = score === null || score === undefined ? "none" : scoreTone(score);
    return h(
      "div",
      { className: `ring ${big ? "big" : ""}`, title: score === null || score === undefined ? "Not analysed yet" : `Feature Fit ${score}/100` },
      s(
        "svg",
        { viewBox: "0 0 40 40", "aria-hidden": "true" },
        s("circle", { cx: "20", cy: "20", r: "16", className: "track" }),
        score === null || score === undefined
          ? null
          : s("circle", { cx: "20", cy: "20", r: "16", className: `fill ${tone}`, pathLength: "100", "stroke-dasharray": `${Math.max(0, Math.min(100, score))} 100`, transform: "rotate(-90 20 20)" })
      ),
      h("span", { className: "n" }, score === null || score === undefined ? "–" : String(score))
    );
  }

  // ── data ───────────────────────────────────────────────────────────────────

  const latestOf = (id) => (state.latest && state.latest[id]) || null;

  function filtered() {
    const q = ui.search.trim().toLowerCase();
    const list = state.features.filter((f) => {
      if (ui.status === "open" && !OPEN.includes(f.status)) return false;
      if (ui.status && ui.status !== "open" && ui.status !== "all" && f.status !== ui.status) return false;
      const a = latestOf(f.id);
      if (ui.verdict === "unanalysed" && a) return false;
      if (ui.verdict && ui.verdict !== "unanalysed" && (!a || (a.verdict !== ui.verdict && a.quadrant !== ui.verdict))) return false;
      if (!q) return true;
      return [f.referenceCode, f.title, f.description, f.category || "", f.module || "", a ? a.summary : ""].join(" ").toLowerCase().includes(q);
    });
    const score = (f) => (latestOf(f.id) ? latestOf(f.id).score : -1);
    if (ui.sort === "score") list.sort((a, b) => score(b) - score(a) || b.upvoteCount - a.upvoteCount);
    else if (ui.sort === "votes") list.sort((a, b) => b.upvoteCount - a.upvoteCount);
    else list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    return list;
  }

  // What to show for a request: this session's run, else the latest record.
  function analysisOf(id) {
    const run = state.runs[id];
    if (run && run.result && run.result.agent) return { agent: run.result.agent, fit: run.result.fit, related: run.result.related, live: run.result };
    const hist = state.history && state.history.featureId === id ? state.history.rows : [];
    const row = hist[0];
    if (!row || !row.report || !row.report.agent) return null;
    const related = (row.report.agent.related || [])
      .map((r) => {
        const f = state.features.find((x) => x.referenceCode.toUpperCase() === r.code.toUpperCase());
        return f ? { id: f.id, code: f.referenceCode, title: f.title, relation: r.relation, why: r.why } : null;
      })
      .filter(Boolean);
    return { agent: row.report.agent, fit: row.report.fit || { score: row.score, verdict: row.verdict, quadrant: row.quadrant }, related, row, signals: row.report.signals };
  }

  // ── views ──────────────────────────────────────────────────────────────────

  function signedOut() {
    return h(
      "div",
      { className: "stack" },
      h("p", null, "See your project's feature requests, and let the agent rate how worth building each one is — from your actual code — with a plan to build it."),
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
      h("div", { className: "row between" }, h("strong", null, envBadge(), "Feature requests"), pill("Connected", "good", state.email ? `Signed in as ${state.email}` : "")),
      h("div", { className: "row" }, projects, h("button", { className: "secondary icon", title: "Refresh", onclick: () => send({ type: "refresh" }), disabled: state.loading }, "↻")),
      folders,
      !state.folders.length ? h("p", { className: "error small" }, "Open the product's code folder in VS Code: the agent analyses requests against it.") : null
    );
  }

  function summary() {
    const all = state.features;
    const analysed = all.filter((f) => latestOf(f.id));
    const count = (fn) => analysed.filter((f) => fn(latestOf(f.id))).length;
    const avg = analysed.length ? Math.round(analysed.reduce((n, f) => n + latestOf(f.id).score, 0) / analysed.length) : null;
    const stats = [
      ["Requests", all.length],
      ["Analysed", analysed.length],
      ["Average fit", avg === null ? "–" : avg],
      ["Build it", count((a) => a.verdict === "build_now")],
      ["Worth building", count((a) => a.verdict === "worth_it")],
      ["Quick wins", count((a) => a.quadrant === "quick_win")],
      ["Needs detail", count((a) => a.verdict === "needs_info")],
      ["Not now", count((a) => a.verdict === "not_now")],
    ];
    const open = all.filter((f) => OPEN.includes(f.status)).length;
    return h(
      "div",
      { className: "card stack" },
      h("div", { className: "row between" }, h("span", { className: "small" }, state.loading ? "Fetching feature requests…" : `${all.length} feature request${all.length === 1 ? "" : "s"} fetched`), pill(`${open} open`, open ? "info" : "good")),
      state.loading ? h("progress") : null,
      h("div", { className: "stats" }, ...stats.map(([l, n]) => h("div", { className: "stat" }, h("div", { className: "n" }, n), h("div", { className: "l" }, l))))
    );
  }

  function tabs() {
    const tab = (v, label) => h("button", { className: ui.view === v ? "" : "secondary", onclick: () => ((ui.view = v), persist(), render()), "aria-pressed": ui.view === v ? "true" : "false" }, label);
    return h("div", { className: "tabs" }, tab("list", "Backlog"), tab("matrix", "Opportunity matrix"));
  }

  function filters() {
    const search = h("input", {
      type: "search",
      id: "fr-search",
      placeholder: "Search requests…",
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
        select("status", "Status", [["open", "Open"], ["all", "All statuses"], ["new", "New"], ["under_review", "Under review"], ["planned", "Planned"], ["in_progress", "In progress"], ["done", "Done"], ["rejected", "Rejected"]]),
        select("verdict", "Verdict", [["", "Any verdict"], ["unanalysed", "Not analysed"], ["build_now", "Build it"], ["worth_it", "Worth building"], ["maybe_later", "Maybe later"], ["not_now", "Not now"], ["needs_info", "Needs detail"], ["quick_win", "Quick wins"], ["big_bet", "Big bets"]]),
        select("sort", "Sort", [["score", "Best fit first"], ["votes", "Most voted"], ["newest", "Newest"]])
      )
    );
  }

  function batchCard() {
    const b = state.batch;
    const list = filtered();
    const todo = list.filter((f) => !latestOf(f.id));
    if (b && b.status === "running") {
      return h(
        "div",
        { className: "card stack" },
        h("div", { className: "section-title" }, "Analyse the backlog", pill("Feature Fit", "info")),
        h("p", { className: "small" }, `Analysing ${b.done + 1} of ${b.total}: ${b.current}`),
        h("progress", { max: String(b.total), value: String(b.done) }),
        h("button", { className: "secondary", onclick: () => send({ type: "cancel" }) }, "Stop")
      );
    }
    const target = todo.length ? todo : list;
    const top = b
      ? b.results
          .filter((r) => r.score !== null)
          .sort((x, y) => y.score - x.score)
          .slice(0, 3)
          .map((r) => {
            const f = state.features.find((x) => x.id === r.featureId);
            return f ? `${f.referenceCode} (${r.score})` : null;
          })
          .filter(Boolean)
      : [];
    return h(
      "div",
      { className: "card stack" },
      h("div", { className: "section-title" }, "Analyse the backlog", pill("Feature Fit", "info")),
      h(
        "button",
        { disabled: !target.length || state.busy, onclick: () => send({ type: "analyseAll", featureIds: target.map((f) => f.id) }), title: "Rates each request in the list against the code, one at a time. Changes nothing." },
        todo.length ? `Analyse all not yet analysed (${todo.length})` : `Re-analyse all shown (${list.length})`
      ),
      b
        ? h("p", { className: "small muted" }, `${b.status === "cancelled" ? "Stopped after" : "Last batch:"} ${b.done} of ${b.total}.${top.length ? ` Top picks: ${top.join(", ")}.` : ""}`)
        : h("p", { className: "small muted" }, "Ranks the requests in the list below by how worth building they are.")
    );
  }

  function featureCard(f) {
    const a = latestOf(f.id);
    const run = state.runs[f.id];
    const running = run && run.status === "running";
    return h(
      "div",
      { className: `card bug feature${running ? " running" : ""}`, onclick: () => send({ type: "select", featureId: f.id }), tabindex: "0", onkeydown: (e) => e.key === "Enter" && send({ type: "select", featureId: f.id }) },
      h(
        "div",
        { className: "feature-head" },
        ring(a ? a.score : null),
        h(
          "div",
          { className: "grow" },
          h("div", { className: "title" }, `${f.referenceCode}: ${f.title}`),
          h("div", { className: "small muted" }, [statusLabel(f.status), `▲ ${f.upvoteCount}`, `💬 ${f.commentCount}`, f.category].filter(Boolean).join(" · "))
        )
      ),
      a ? h("div", { className: "small headline" }, a.summary) : null,
      h(
        "div",
        { className: "badges" },
        running ? pill("Analysing…", "info") : null,
        a ? pill(verdictLabel(a.verdict), VERDICT_TONE[a.verdict]) : pill("Not analysed", "neutral"),
        a ? pill(quadrantLabel(a.quadrant), QUADRANT_TONE[a.quadrant]) : null,
        a && a.size ? pill(a.size, "neutral", "Size") : null,
        a ? h("span", { className: "small muted" }, `${ago(a.createdAt)}${a.userName ? ` by ${a.userName}` : ""}`) : null
      ),
      h(
        "div",
        { className: "actions" },
        h("button", { className: a ? "secondary" : "", disabled: state.busy, onclick: (e) => (e.stopPropagation(), send({ type: "analyse", featureId: f.id, instructions: "" })) }, a ? "Re-analyse" : "Analyse"),
        h("button", { className: "secondary", onclick: (e) => (e.stopPropagation(), send({ type: "select", featureId: f.id })) }, a ? "See why" : "More…"),
        h("button", { className: "secondary", title: "Build a prompt from this request for your own AI coding agent", onclick: (e) => (e.stopPropagation(), send({ type: "aiPrompt", featureId: f.id })) }, "AI prompt")
      )
    );
  }

  function renderList() {
    const holder = document.getElementById("fr-list");
    if (!holder) return;
    holder.replaceChildren();
    const list = filtered();
    if (state.error) holder.append(h("p", { className: "error" }, state.error));
    else if (!state.loading && !state.features.length) holder.append(h("p", { className: "muted" }, "This project has no feature requests yet."));
    else if (!state.loading && !list.length) holder.append(h("p", { className: "muted" }, "No requests match these filters."));
    for (const f of list) holder.append(featureCard(f));
    const count = document.getElementById("fr-count");
    if (count) count.textContent = `${list.length} shown`;
  }

  // Value (impact) against effort (ease), with the analysed requests as dots.
  function matrix() {
    const W = 300;
    const H = 230;
    const pad = 26;
    const x = (ease) => pad + ((ease - 1) / 4) * (W - pad * 2);
    const y = (impact) => H - pad - ((impact - 1) / 4) * (H - pad * 2);
    const points = filtered()
      .map((f) => ({ f, a: latestOf(f.id) }))
      .filter((p) => p.a && p.a.impact !== null && p.a.ease !== null);
    // Requests in the same spot are fanned out a little so each can be clicked.
    const seen = {};
    const dots = points.map(({ f, a }) => {
      const key = `${a.ease}|${a.impact}`;
      const k = (seen[key] = (seen[key] || 0) + 1) - 1;
      const angle = k * 2.4;
      const spread = k ? 7 + k * 1.5 : 0;
      const r = 4 + Math.min(5, Math.log2(1 + f.upvoteCount) * 1.4);
      return s(
        "circle",
        {
          cx: String(x(a.ease) + Math.cos(angle) * spread),
          cy: String(y(a.impact) + Math.sin(angle) * spread),
          r: String(r),
          className: `dot ${scoreTone(a.score)}`,
          tabindex: "0",
          role: "button",
          "aria-label": `${f.referenceCode}: ${f.title}, fit ${a.score}`,
          onclick: () => send({ type: "select", featureId: f.id }),
          onkeydown: (e) => e.key === "Enter" && send({ type: "select", featureId: f.id }),
        },
        s("title", null, `${f.referenceCode}: ${f.title}\nFit ${a.score} · ${verdictLabel(a.verdict)} · ${f.upvoteCount} votes`)
      );
    });
    const mid = { x: x(3), y: y(3) };
    const quad = (label, qx, qy, anchor) => s("text", { x: String(qx), y: String(qy), className: "quad-label", "text-anchor": anchor }, label);
    const chart = s(
      "svg",
      { viewBox: `0 0 ${W} ${H}`, className: "matrix", role: "img", "aria-label": "Opportunity matrix: value against ease" },
      s("rect", { x: String(mid.x), y: String(pad), width: String(W - pad - mid.x), height: String(mid.y - pad), className: "q-win" }),
      s("rect", { x: String(pad), y: String(pad), width: String(mid.x - pad), height: String(mid.y - pad), className: "q-bet" }),
      s("rect", { x: String(mid.x), y: String(mid.y), width: String(W - pad - mid.x), height: String(H - pad - mid.y), className: "q-fill" }),
      s("rect", { x: String(pad), y: String(mid.y), width: String(mid.x - pad), height: String(H - pad - mid.y), className: "q-pit" }),
      s("line", { x1: String(mid.x), y1: String(pad), x2: String(mid.x), y2: String(H - pad), className: "axis-mid" }),
      s("line", { x1: String(pad), y1: String(mid.y), x2: String(W - pad), y2: String(mid.y), className: "axis-mid" }),
      quad("Quick wins", W - pad - 4, pad + 12, "end"),
      quad("Big bets", pad + 4, pad + 12, "start"),
      quad("Fill-ins", W - pad - 4, H - pad - 5, "end"),
      quad("Money pits", pad + 4, H - pad - 5, "start"),
      s("text", { x: String(W / 2), y: String(H - 6), className: "axis-label", "text-anchor": "middle" }, "Easier to build →"),
      s("text", { x: "10", y: String(H / 2), className: "axis-label", "text-anchor": "middle", transform: `rotate(-90 10 ${H / 2})` }, "More value →"),
      ...dots
    );
    const top = points
      .slice()
      .sort((p, q) => q.a.score - p.a.score)
      .slice(0, 5);
    return h(
      "div",
      { className: "stack" },
      h("div", { className: "card stack" }, h("div", { className: "section-title" }, "Opportunity matrix", h("span", { className: "small muted" }, `${points.length} analysed`)), points.length ? chart : h("p", { className: "small muted" }, "Analyse some requests to see them here."), h("p", { className: "small muted" }, "Dot size is votes; colour is the Fit score. Click a dot to see why.")),
      top.length
        ? h(
            "div",
            { className: "card stack" },
            h("div", { className: "section-title" }, "Top picks"),
            h(
              "ol",
              { className: "plain top-picks" },
              ...top.map(({ f, a }) => h("li", null, link(`${f.referenceCode}: ${f.title}`, () => send({ type: "select", featureId: f.id })), " ", pill(String(a.score), VERDICT_TONE[a.verdict]), h("div", { className: "small muted" }, a.summary)))
            )
          )
        : null
    );
  }

  // ── one request ────────────────────────────────────────────────────────────

  const fileLink = (p, line) => link(`${p}${line ? `:${line}` : ""}`, () => send({ type: "openFile", path: p, line }), { className: "file", title: "Open in the editor" });

  function liveRun(run) {
    if (!run) return null;
    if (run.status === "running") {
      const last = run.events[run.events.length - 1];
      return h(
        "div",
        { className: "card stack" },
        h("div", { className: "row between" }, h("strong", null, "Analysing…"), h("button", { className: "secondary", onclick: () => send({ type: "cancel" }) }, "Stop")),
        last ? h("progress", { max: String(last.maxSteps), value: String(last.n) }) : h("progress"),
        h("ol", { className: "events small" }, ...run.events.slice(-12).map((e) => h("li", null, h("span", { className: "action" }, ACTION[e.action] || e.action), e.target ? [" ", h("span", { className: "mono" }, e.target)] : null, h("div", { className: "muted" }, e.thought))))
      );
    }
    if (run.status === "error" || run.status === "cancelled") return h("p", { className: run.status === "error" ? "error small" : "muted small" }, run.message || "");
    return null;
  }

  function ratingRow(key, label, hint, r) {
    if (!r) return null;
    return h(
      "div",
      { className: "rating" },
      h("div", { className: "row between" }, h("span", { title: hint }, h("strong", null, label)), h("span", { className: "small mono" }, `${r.score}/5`)),
      h("div", { className: "bar" }, h("div", { className: `fill s${Math.max(1, Math.min(5, r.score))}` })),
      h("div", { className: "small muted" }, r.reason)
    );
  }

  function demandRow(signals, fit) {
    if (!fit || !fit.demand) return null;
    const why = signals ? `${signals.votes} vote${signals.votes === 1 ? "" : "s"}, ${signals.comments} comment${signals.comments === 1 ? "" : "s"}${signals.duplicates ? `, ${signals.duplicates} similar request${signals.duplicates === 1 ? "" : "s"}` : ""}.` : "From votes, comments and similar requests.";
    return ratingRow("demand", "Demand", "From real votes and comments, not the agent", { score: fit.demand, reason: `${why} Worked out from what people did, not by the agent.` });
  }

  function section(title, ...body) {
    const items = body.flat().filter(Boolean);
    if (!items.length) return null;
    return h("div", { className: "stack tight" }, h("div", { className: "section-title" }, title), ...items);
  }

  function analysisView(feature, a) {
    const r = a.agent;
    const fit = a.fit || {};
    const live = a.live;
    return h(
      "div",
      { className: "stack" },
      h(
        "div",
        { className: `card verdict-card ${fit.score !== undefined ? scoreTone(fit.score) : ""}` },
        h(
          "div",
          { className: "feature-head" },
          ring(fit.score, "big"),
          h(
            "div",
            { className: "grow stack tight" },
            h("div", { className: "badges" }, fit.verdict ? pill(verdictLabel(fit.verdict), VERDICT_TONE[fit.verdict]) : null, fit.quadrant ? pill(quadrantLabel(fit.quadrant), QUADRANT_TONE[fit.quadrant]) : null, pill(r.size, "neutral", "Size")),
            h("strong", { className: "headline-big" }, r.headline),
            r.estimate ? h("span", { className: "small muted" }, `⏱ ${r.estimate}`) : null
          )
        ),
        h("p", { className: "small pre" }, r.summary)
      ),
      r.wow ? h("div", { className: "card wow stack tight" }, h("strong", null, "✨ Make it stand out"), h("div", { className: "small pre" }, r.wow)) : null,
      section(
        "Why this score",
        ...DIMENSIONS.map(([k, l, hint]) => ratingRow(k, l, hint, r.ratings[k])),
        demandRow(a.signals || { votes: feature.upvoteCount, comments: feature.commentCount, duplicates: (a.related || []).filter((x) => x.relation === "duplicate").length }, fit)
      ),
      r.userStory ? section("User story", h("p", { className: "small pre story" }, r.userStory)) : null,
      section("Acceptance criteria", r.acceptanceCriteria.length ? h("ul", { className: "plain checks small" }, ...r.acceptanceCriteria.map((c) => h("li", null, c))) : null),
      section("Already in the code", r.existingSupport.length ? h("ul", { className: "plain small" }, ...r.existingSupport.map((x) => h("li", null, fileLink(x.path, x.line), x.what ? ` — ${x.what}` : ""))) : null),
      section(
        "Plan",
        r.plan.length ? h("ol", { className: "plain small plan" }, ...r.plan.map((p) => h("li", null, p.step, p.files.length ? h("div", { className: "files" }, ...p.files.map((f, i) => [i ? ", " : "", fileLink(f)])) : null))) : null
      ),
      section("Files", r.files.length ? h("ul", { className: "plain small" }, ...r.files.map((f) => h("li", null, pill(f.change === "new" ? "New" : "Change", f.change === "new" ? "good" : "info"), " ", f.change === "new" ? h("span", { className: "mono" }, f.path) : fileLink(f.path), f.why ? ` — ${f.why}` : ""))) : null),
      section("Risks", r.risks.length ? h("ul", { className: "plain small" }, ...r.risks.map((x) => h("li", null, x))) : null),
      section(
        "Questions for the requester",
        r.openQuestions.length ? h("ul", { className: "plain small" }, ...r.openQuestions.map((x) => h("li", null, x))) : null,
        r.openQuestions.length ? h("button", { className: "secondary", onclick: () => send({ type: "askQuestions", featureId: feature.id }) }, `Ask ${feature.submittedBy ? feature.submittedBy.name : "the requester"}`) : null
      ),
      section(
        "Related requests",
        a.related && a.related.length
          ? h("ul", { className: "plain small" }, ...a.related.map((x) => h("li", null, pill(RELATION[x.relation] || x.relation, x.relation === "conflicts" ? "bad" : x.relation === "duplicate" ? "warn" : "info"), " ", link(`${x.code}: ${x.title}`, () => send({ type: "select", featureId: x.id })), x.why ? h("div", { className: "muted" }, x.why) : null)))
          : null
      ),
      section("Cheaper ways to get most of it", r.alternatives.length ? h("ul", { className: "plain small" }, ...r.alternatives.map((x) => h("li", null, x))) : null),
      live && live.warnings && live.warnings.length ? h("ul", { className: "warning-list small" }, ...live.warnings.map((w) => h("li", null, w))) : null,
      live
        ? h("p", { className: "small muted" }, `${live.steps} steps · ${live.filesRead} files read · ${live.creditsCharged.toLocaleString("en-US")} tokens · ${live.recorded ? "Recorded in ServiceDesk4u" : live.recordError ? `Not recorded: ${live.recordError}` : "Recording…"}`)
        : a.row
          ? h("p", { className: "small muted" }, `Analysed ${ago(a.row.createdAt)}${a.row.user ? ` by ${a.row.user.name}` : ""}${a.row.branch ? ` on ${a.row.branch}` : ""}`)
          : null,
      h(
        "div",
        { className: "row wrap" },
        h("button", { onclick: () => send({ type: "openBrief", featureId: feature.id }), title: "Open the analysis as a Markdown brief in an editor tab" }, "Open as brief"),
        h("button", { className: "secondary", onclick: () => send({ type: "setStatus", featureId: feature.id }), title: "Change the request's status in ServiceDesk4u" }, "Move to…")
      )
    );
  }

  function historyView(id) {
    const hst = state.history && state.history.featureId === id ? state.history : null;
    if (!hst || hst.rows.length < 2) return null;
    const trend = hst.rows
      .slice(0, 8)
      .reverse()
      .map((r) => r.score)
      .join(" → ");
    return h(
      "div",
      { className: "stack tight history" },
      h("div", { className: "section-title" }, "Earlier analyses", h("span", { className: "small muted mono" }, trend)),
      ...hst.rows.slice(1, 8).map((r) => h("div", { className: "small row between" }, h("span", null, `${ago(r.createdAt)}${r.user ? ` · ${r.user.name}` : ""}`), h("span", null, pill(String(r.score), VERDICT_TONE[r.verdict]), " ", verdictLabel(r.verdict))))
    );
  }

  function detail(f) {
    const run = state.runs[f.id];
    const running = run && run.status === "running";
    const a = analysisOf(f.id);
    const hst = state.history && state.history.featureId === f.id ? state.history : null;
    const instructions = h("textarea", {
      rows: "2",
      placeholder: "Context for the agent (optional), e.g. “we're moving to GraphQL next quarter”",
      value: ui.instructions[f.id] || "",
      oninput: (e) => ((ui.instructions[f.id] = e.target.value), persist()),
    });
    return h(
      "div",
      { className: "stack" },
      h("div", { className: "row between" }, link("← All requests", () => send({ type: "select", featureId: null })), link("Open in ServiceDesk4u", () => send({ type: "openFeature", featureId: f.id }))),
      h("strong", null, `${f.referenceCode}: ${f.title}`),
      h("div", { className: "badges" }, pill(statusLabel(f.status), "neutral"), pill(`▲ ${f.upvoteCount}`, "neutral", "Votes"), pill(`💬 ${f.commentCount}`, "neutral", "Comments"), f.category ? pill(f.category, "neutral") : null),
      h("p", { className: "pre small" }, f.description),
      f.adminResponse ? h("p", { className: "small muted pre" }, `Team: ${f.adminResponse}`) : null,
      h("div", { className: "small muted" }, `Asked ${ago(f.createdAt)}${f.submittedBy ? ` by ${f.submittedBy.name}` : ""}`),
      h("hr"),
      instructions,
      h(
        "button",
        { disabled: state.busy, onclick: () => send({ type: "analyse", featureId: f.id, instructions: ui.instructions[f.id] || "" }), title: "The agent reads your code (read-only) and rates this request" },
        running ? "Analysing…" : a ? "Re-analyse with Feature Fit" : "Analyse with Feature Fit"
      ),
      state.busy && !running ? h("p", { className: "small muted" }, "Another analysis is in progress.") : null,
      h("div", { className: "row between" }, h("span", { className: "small muted" }, "Hand it to your own AI coding agent (Claude Code, Cursor, Copilot…)."), h("button", { className: "secondary", title: "Builds the prompt on this machine, with the request and its analysis. Nothing is sent anywhere.", onclick: () => send({ type: "aiPrompt", featureId: f.id }) }, "Generate AI prompt")),
      liveRun(run),
      a ? analysisView(f, a) : hst && hst.loading ? h("p", { className: "small muted" }, "Loading the latest analysis…") : !running ? h("p", { className: "small muted" }, "Not analysed yet. The agent will rate value, fit, ease, safety, reuse and clarity from your code, with a plan to build it.") : null,
      historyView(f.id)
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
    const f = state.selectedId && state.features.find((x) => x.id === state.selectedId);
    if (f) app.append(detail(f));
    else if (ui.view === "matrix") app.append(h("div", { className: "stack" }, summary(), tabs(), filters(), matrix()));
    else {
      app.append(h("div", { className: "stack" }, summary(), tabs(), filters(), batchCard(), h("div", { className: "section-title" }, "Feature requests", h("span", { className: "small muted", id: "fr-count" })), h("div", { className: "stack", id: "fr-list" })));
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
