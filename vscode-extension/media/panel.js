// media/panel.js — the ServiceDesk4u sidebar UI. Plain DOM, no framework.
// All text from the server or the model goes in through textContent, never
// innerHTML.
(function () {
  const vscode = acquireVsCodeApi();
  const app = document.getElementById("app");
  const saved = vscode.getState() || {};
  let state = null;
  let requestedGuides = "";
  // What the person typed, kept across re-renders and panel reloads.
  const form = { projectId: saved.projectId || "", folder: saved.folder || "", request: saved.request || "", extend: saved.extend || null, extendRequest: saved.extendRequest || "" };

  const send = (msg) => vscode.postMessage(msg);
  const persist = () => vscode.setState(form);

  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "className") el.className = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }

  const ACTION_LABEL = {
    list_dir: "Looking at",
    read_file: "Reading",
    grep: "Searching",
    write_overview: "Writing the overview",
    write_section: "Writing a section",
    finish: "Finishing",
  };

  // Shown whenever the extension points at the test environment, so a guide is
  // never generated against the wrong server by accident.
  const envBadge = () => (state && state.environment === "test" ? h("span", { className: "env-test", title: "Using the test environment" }, "TEST") : null);

  function signedOut() {
    return h(
      "div",
      { className: "stack" },
      h("p", null, "Generate step-by-step testing guides from your code. Testers follow them in ServiceDesk4u and tick each step off."),
      h("button", { onclick: () => send({ type: "signIn" }) }, "Sign in to ServiceDesk4u"),
      h(
        "p",
        { className: "muted small" },
        "Server: ",
        envBadge(),
        h("code", null, state.apiUrl || ""),
        " · ",
        h("a", { href: "#", onclick: (e) => (e.preventDefault(), send({ type: "openSettings" })) }, "change")
      )
    );
  }

  // "Cover more": a guide that exists plus what it should also cover.
  function extendView() {
    const target = form.extend;
    const go = h(
      "button",
      {
        disabled: !form.extendRequest.trim(),
        onclick: () => {
          send({ type: "extendGuide", projectId: form.projectId, folder: form.folder, guideId: target.id, request: form.extendRequest });
          form.extend = null;
          form.extendRequest = "";
          persist();
        },
      },
      "Extend guide"
    );
    return h(
      "div",
      { className: "stack" },
      h("strong", null, "Extend: " + target.title),
      h("label", { for: "extend" }, "What else should it cover?"),
      h("textarea", {
        id: "extend",
        rows: "6",
        maxlength: "4000",
        placeholder: "e.g. Also cover bulk import of contacts, and what each role sees on the Activity log tab. The current steps don't test deleting.",
        oninput: (e) => ((form.extendRequest = e.target.value), persist(), (go.disabled = !form.extendRequest.trim())),
      }, form.extendRequest),
      go,
      h(
        "p",
        { className: "muted small" },
        "The AI reads the guide and the code for what you describe, then adds new sections. Existing steps and testers' ticks stay as they are. Each step is one AI request."
      ),
      h("button", { className: "secondary", onclick: () => ((form.extend = null), persist(), render()) }, "Cancel")
    );
  }

  function formView() {
    const projects = state.projects || [];
    const folders = state.folders || [];
    if (!form.projectId || !projects.some((p) => p.id === form.projectId)) {
      form.projectId = projects.some((p) => p.id === state.lastProjectId) ? state.lastProjectId : projects[0] ? projects[0].id : "";
    }
    if (!form.folder || !folders.some((f) => f.path === form.folder)) form.folder = folders[0] ? folders[0].path : "";
    persist();

    const canRun = form.projectId && form.folder && form.request.trim().length > 0;
    const button = h("button", { disabled: !canRun, onclick: () => send({ type: "generate", ...form }) }, "Generate guide");
    const update = () => {
      persist();
      button.disabled = !(form.projectId && form.folder && form.request.trim());
    };

    return h(
      "div",
      { className: "stack" },
      h("label", { for: "project" }, "ServiceDesk4u project"),
      h(
        "div",
        { className: "row" },
        h(
          "select",
          { id: "project", onchange: (e) => ((form.projectId = e.target.value), update(), render()) },
          projects.length ? projects.map((p) => h("option", { value: p.id, selected: p.id === form.projectId }, p.name)) : h("option", { value: "" }, "No projects")
        ),
        h("button", { className: "secondary icon", title: "Reload projects", onclick: () => send({ type: "refreshProjects" }) }, "↻")
      ),
      state.projectsError ? h("p", { className: "error small" }, state.projectsError) : null,
      folders.length > 1
        ? [
            h("label", { for: "folder" }, "Code to read"),
            h(
              "select",
              { id: "folder", onchange: (e) => ((form.folder = e.target.value), update()) },
              folders.map((f) => h("option", { value: f.path, selected: f.path === form.folder }, f.name))
            ),
          ]
        : null,
      folders.length === 0 ? h("p", { className: "error small" }, "Open your project's folder in VS Code first.") : null,
      h("label", { for: "request" }, "What should the guide cover?"),
      h("textarea", {
        id: "request",
        rows: "5",
        maxlength: "4000",
        placeholder: "e.g. Testing guide for community contacts and notifications, from login to the end. Include what each role can and can't see.",
        oninput: (e) => ((form.request = e.target.value), update()),
      }, form.request),
      button,
      h(
        "p",
        { className: "muted small" },
        "The guide is saved to ServiceDesk4u as a draft for your project lead to review. Each step is one AI request."
      ),
      h("hr", null),
      h(
        "button",
        {
          className: "secondary",
          disabled: !(form.projectId && form.folder),
          title: "Compare each generated guide's commit with your code now",
          onclick: () => send({ type: "checkDrift", projectId: form.projectId, folder: form.folder }),
        },
        "Check guides for code changes"
      ),
      guidesList()
    );
  }

  // Guides already in ServiceDesk4u for the selected project — earlier runs live there.
  function guidesList() {
    const g = state.guides || { projectId: "", items: [], error: "" };
    if (form.projectId && g.projectId !== form.projectId) {
      // Ask once per project, not on every re-render while it loads.
      if (requestedGuides !== form.projectId) {
        requestedGuides = form.projectId;
        send({ type: "loadGuides", projectId: form.projectId });
      }
      return h("p", { className: "muted small" }, "Loading this project's guides…");
    }
    if (g.error) return h("p", { className: "error small" }, g.error);
    return h(
      "div",
      { className: "stack" },
      h(
        "div",
        { className: "row between" },
        h("strong", null, `Guides in this project (${g.items.length})`),
        h("button", { className: "secondary icon", title: "Reload guides", onclick: () => send({ type: "loadGuides", projectId: form.projectId }) }, "↻")
      ),
      g.items.length
        ? h(
            "ul",
            { className: "guides" },
            g.items.map((x) =>
              h(
                "li",
                null,
                h("a", { href: "#", onclick: (e) => (e.preventDefault(), send({ type: "openGuideById", projectId: form.projectId, guideId: x.id })) }, x.title),
                h(
                  "span",
                  { className: "muted small" },
                  ` · ${x.status === "published" ? "published" : "draft"} · ${x.checkCount} steps` +
                    (x.drift && (x.drift.affectedChecks.length || x.drift.changedFiles.length) ? " · code changed" : "") +
                    " · "
                ),
                h(
                  "a",
                  {
                    href: "#",
                    title: "Ask the AI to cover more in this guide",
                    onclick: (e) => (e.preventDefault(), (form.extend = { id: x.id, title: x.title }), (form.extendRequest = ""), persist(), render()),
                  },
                  "Extend"
                )
              )
            )
          )
        : h("p", { className: "muted small" }, "No guides yet. Generated guides appear here and in the project's Testing Guides tab.")
    );
  }

  function driftView(drift) {
    if (drift.status === "checking") {
      return h("div", { className: "stack" }, h("strong", null, "Checking guides against your code…"), h("progress", null));
    }
    if (drift.status === "error") {
      return h(
        "div",
        { className: "stack" },
        h("div", { className: "card failure" }, h("strong", null, "Couldn't check the guides"), h("div", null, drift.message)),
        h("button", { className: "secondary", onclick: () => send({ type: "closeDrift" }) }, "Back")
      );
    }
    const results = drift.results || [];
    const outdated = results.filter((r) => !r.error && (r.affectedChecks.length || r.changedFiles.length));
    return h(
      "div",
      { className: "stack" },
      h(
        "strong",
        null,
        !results.length
          ? "No guides in this project were generated from this folder."
          : outdated.length
            ? `${outdated.length} of ${results.length} guides may be outdated`
            : `All ${results.length} guides match your code`
      ),
      results.map((r) =>
        h(
          "div",
          { className: "card" + (r.error ? " failure" : r.affectedChecks.length || r.changedFiles.length ? " warning" : " success") },
          h("strong", null, r.guide.title),
          r.error
            ? h("div", { className: "small" }, r.error)
            : r.affectedChecks.length || r.changedFiles.length
              ? [
                  h(
                    "div",
                    { className: "small" },
                    r.affectedChecks.length
                      ? `${r.affectedChecks.length} step${r.affectedChecks.length === 1 ? "" : "s"} may be outdated: ${r.affectedChecks.slice(0, 8).join(", ")}${r.affectedChecks.length > 8 ? "…" : ""}`
                      : "Files it was written from changed; no step points at them directly."
                  ),
                  h(
                    "details",
                    null,
                    h("summary", { className: "small" }, `${r.changedFiles.length} changed file${r.changedFiles.length === 1 ? "" : "s"}`),
                    h(
                      "ul",
                      { className: "files" },
                      r.changedFiles.slice(0, 50).map((f) =>
                        h("li", null, h("a", { href: "#", onclick: (e) => (e.preventDefault(), send({ type: "openFile", path: f })) }, f))
                      )
                    )
                  ),
                  h("button", { onclick: () => send({ type: "refreshGuide", guideId: r.guide.id }) }, "Refresh this guide"),
                ]
              : h("div", { className: "small muted" }, "Up to date.")
        )
      ),
      h(
        "p",
        { className: "muted small" },
        "Refreshing reads the changed files and rewrites only the sections that changed. Testers' ticks stay on steps that still exist."
      ),
      h("button", { className: "secondary", onclick: () => send({ type: "closeDrift" }) }, "Back")
    );
  }

  function progressView(run) {
    const steps = run.events.filter((e) => e.type === "step");
    const parts = run.events.filter((e) => e.type === "part");
    const last = steps[steps.length - 1];
    const sectionsWritten = parts.filter((p) => p.kind === "section" && p.ok).map((p) => p.title);
    const overview = parts.find((p) => p.kind === "overview" && p.ok);
    const saving = run.events.some((e) => e.type === "saving") && run.status === "running";

    const log = h(
      "ol",
      { className: "log", reversed: true },
      steps
        .slice(-40)
        .reverse()
        .map((s) =>
          h(
            "li",
            null,
            h("span", { className: "action" }, ACTION_LABEL[s.action] || s.action),
            s.target ? h("span", { className: "target" }, " " + s.target) : null,
            h("div", { className: "muted small" }, s.thought)
          )
        )
    );

    const lastEvent = run.events[run.events.length - 1];
    const retrying = run.status === "running" && lastEvent && lastEvent.type === "retry" ? lastEvent : null;

    return h(
      "div",
      { className: "stack" },
      retrying
        ? h(
            "div",
            { className: "card warning" },
            h("strong", null, `The AI didn't answer. Trying again (${retrying.attempt} of ${retrying.of})…`),
            h("div", { className: "small muted" }, `Waiting ${retrying.waitSeconds} seconds first. ${retrying.message}`)
          )
        : null,
      run.status === "running"
        ? h(
            "div",
            { className: "row between" },
            h("strong", null, saving ? "Saving to ServiceDesk4u…" : last ? `Step ${last.n} of up to ${last.maxSteps}` : "Starting…"),
            h("button", { className: "secondary", onclick: () => send({ type: "cancel" }) }, "Stop")
          )
        : null,
      last ? h("progress", { max: String(last.maxSteps), value: String(last.n) }) : null,
      overview || sectionsWritten.length
        ? h(
            "div",
            { className: "card" },
            h("strong", null, overview ? overview.title : "Guide"),
            h("ul", { className: "parts" }, sectionsWritten.map((t) => h("li", null, "✓ " + t)))
          )
        : null,
      steps.length ? log : null
    );
  }

  function doneView(run) {
    const r = run.result;
    return h(
      "div",
      { className: "stack" },
      r.partial
        ? h(
            "div",
            { className: "card warning" },
            h("strong", null, "Stopped early. Saved what was written"),
            h("div", null, r.title),
            h("div", { className: "small" }, r.stoppedBecause || ""),
            h("div", { className: "small muted" }, "It's in ServiceDesk4u as a draft. To cover the rest, click Extend next to it in the guide list and say what is missing.")
          )
        : h("div", { className: "card success" }, h("strong", null, r.updatedExisting ? "Guide updated" : "Saved as a draft"), h("div", null, r.title)),
      r.repairs && r.repairs.length
        ? h(
            "div",
            { className: "card warning" },
            h("strong", null, "Fixed automatically. Check the draft"),
            h("div", { className: "small" }, "ServiceDesk4u kept refusing these parts, so they were shortened or removed to save the rest:"),
            h("ul", { className: "parts" }, r.repairs.map((t) => h("li", { className: "small" }, t)))
          )
        : null,
      h("button", { onclick: () => send({ type: "openGuide" }) }, "Open in ServiceDesk4u"),
      h(
        "p",
        { className: "muted small" },
        `${r.steps} steps` + (r.updatedExisting && r.sectionsWritten !== undefined ? ` · ${r.sectionsWritten} section${r.sectionsWritten === 1 ? "" : "s"} written or changed` : "") + (r.creditsCharged ? ` · ${r.creditsCharged.toLocaleString("en-US")} tokens` : "") + ". Check each expected result against the running app before publishing — items marked [VERIFY] are the agent's best guess."
      ),
      h(
        "details",
        null,
        h("summary", null, `Files sent to ServiceDesk4u (${r.filesSent.length})`),
        h(
          "ul",
          { className: "files" },
          r.filesSent.map((f) =>
            h("li", null, h("a", { href: "#", onclick: (e) => (e.preventDefault(), send({ type: "openFile", path: f })) }, f))
          )
        )
      ),
      h("button", { className: "secondary", onclick: () => send({ type: "reset" }) }, "Generate another")
    );
  }

  function errorView(run) {
    return h(
      "div",
      { className: "stack" },
      h("div", { className: "card failure" }, h("strong", null, run.message === "Cancelled" ? "Stopped" : "Couldn't finish the guide"), h("div", null, run.message)),
      run.savedTo
        ? h(
            "div",
            { className: "card" },
            h("strong", null, "Your guide wasn't thrown away"),
            h("div", { className: "small muted" }, "It's saved on this computer, so the work isn't lost:"),
            h("div", { className: "small" }, run.savedTo),
            h("button", { className: "secondary", onclick: () => send({ type: "openDraft" }) }, "Open saved guide")
          )
        : null,
      h("button", { onclick: () => send({ type: "reset" }) }, "Try again"),
      progressView(run)
    );
  }

  function render() {
    if (!state) return;
    let body;
    if (!state.signedIn) body = signedOut();
    else if (state.run.status === "running") body = progressView(state.run);
    else if (state.run.status === "done") body = doneView(state.run);
    else if (state.run.status === "error") body = errorView(state.run);
    else if (state.drift && state.drift.status !== "idle") body = driftView(state.drift);
    else if (form.extend) body = extendView();
    else body = formView();

    const header = state.signedIn
      ? h(
          "div",
          { className: "row between muted small header" },
          h("span", null, envBadge(), state.email ? `Signed in as ${state.email}` : "Signed in", state.environment === "test" ? ` · ${state.apiUrl}` : ""),
          h("a", { href: "#", onclick: (e) => (e.preventDefault(), send({ type: "signOut" })) }, "Sign out")
        )
      : null;
    app.replaceChildren(...[header, body].filter(Boolean));
  }

  window.addEventListener("message", (e) => {
    const msg = e.data;
    if (msg.type === "state") {
      state = msg;
      render();
    } else if (msg.type === "event" && state && state.run.status === "running") {
      state.run.events.push(msg.event);
      render();
    }
  });

  send({ type: "ready" });
})();
