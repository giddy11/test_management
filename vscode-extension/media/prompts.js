// media/prompts.js — the Prompt generator view. Plain DOM, no framework.
// The state lives in the extension (src/prompts/session.ts); this file draws it
// and sends what the person does. Everything that comes from the model, a bug
// report or the workspace goes in through textContent, never innerHTML.
(function () {
  const vscode = acquireVsCodeApi();
  const app = document.getElementById("app");
  let state = null;

  // Draft text the extension hasn't seen yet, and what only this view tracks.
  const ui = { pending: {}, timer: null, editing: false, text: "", copied: false, copiedTimer: null, ctxOpen: true };
  let formKey = ""; // which form is drawn: category and revision

  const send = (msg) => vscode.postMessage(msg);

  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "className") el.className = v;
      else if (k === "value") el.value = v;
      else if (k === "checked") el.checked = Boolean(v);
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

  // ── what has been typed, sent to the extension a moment later ──────────────

  function flush() {
    clearTimeout(ui.timer);
    if (Object.keys(ui.pending).length) {
      send({ type: "update", values: ui.pending });
      ui.pending = {};
    }
    if (ui.editing) {
      send({ type: "editPrompt", text: ui.text });
      // The extension doesn't answer an edit, so keep this view's copy in step with it.
      if (state && state.prompt !== null && ui.text !== state.prompt) {
        state.prompt = ui.text;
        state.edited = true;
      }
    }
  }
  const later = () => (clearTimeout(ui.timer), (ui.timer = setTimeout(flush, 250)));
  function typed(id, value) {
    ui.pending[id] = value;
    later();
  }
  const act = (msg) => () => (flush(), send(msg));

  // ── the form ───────────────────────────────────────────────────────────────

  const category = () => state.categories.find((c) => c.id === state.category);

  function picker() {
    const cur = category();
    return h(
      "div",
      { className: "stack" },
      h("div", { className: "section-title" }, "What do you need?"),
      h(
        "div",
        { className: "cats", role: "group", "aria-label": "Category" },
        ...state.categories.map((c) =>
          h("button", { className: `cat${c.id === state.category ? " on" : ""}`, "aria-pressed": c.id === state.category ? "true" : "false", title: c.description, onclick: () => (flush(), send({ type: "setCategory", category: c.id })) }, h("span", { className: "ico", "aria-hidden": "true" }, c.icon), h("span", null, c.label))
        )
      ),
      h("p", { className: "muted small" }, cur.description)
    );
  }

  function field(f) {
    const id = `pf-${f.id}`;
    const value = state.values[f.id] || "";
    let control;
    if (f.kind === "select") {
      control = h(
        "select",
        { id, onchange: (e) => (ui.pending[f.id] = e.target.value, flush()) },
        ...f.options.map((o, i) => h("option", { value: o.value, selected: value ? o.value === value : i === 0 }, o.label))
      );
    } else if (f.kind === "text") {
      control = h("input", { id, type: "text", value, placeholder: f.placeholder || "", oninput: (e) => typed(f.id, e.target.value) });
    } else {
      control = h("textarea", {
        id,
        rows: String(f.rows || 3),
        className: f.kind === "code" ? "mono" : "",
        placeholder: f.placeholder || "",
        value,
        spellcheck: f.kind === "code" ? "false" : "true",
        oninput: (e) => typed(f.id, e.target.value),
        onkeydown: (e) => (e.ctrlKey || e.metaKey) && e.key === "Enter" && (e.preventDefault(), flush(), send({ type: "generate" })),
      });
    }
    return h(
      "div",
      { className: "field", "data-label": f.label },
      h("label", { for: id }, f.label, f.required === true ? h("span", { className: "req", title: "Required" }, " *") : null, f.required === "unless-code" ? h("span", { className: "muted small hint" }, " (or select code below)") : null),
      control
    );
  }

  function form() {
    return h("div", { className: "stack", id: "form" }, ...category().fields.map(field));
  }

  function markMissing() {
    for (const el of document.querySelectorAll("#form .field")) el.classList.toggle("invalid", state.missing.includes(el.getAttribute("data-label")));
  }

  // ── saved templates ────────────────────────────────────────────────────────

  function templates() {
    const list = state.templates;
    return h(
      "details",
      { className: "templates" },
      h("summary", { className: "small" }, list.length ? `Saved templates (${list.length})` : "Saved templates"),
      h(
        "div",
        { className: "stack pad-top" },
        ...list.map((t) => h("div", { className: "row between tpl" }, h("span", { className: "grow", title: t.name }, t.name), h("span", { className: "row" }, link("Use", act({ type: "applyTemplate", id: t.id })), link("Delete", act({ type: "deleteTemplate", id: t.id }))))),
        !list.length ? h("p", { className: "muted small" }, "Save the fields you fill in often (a favourite custom task, a standard bug brief) and reuse them in one click.") : null,
        h("div", null, h("button", { className: "secondary", onclick: act({ type: "saveTemplate" }) }, "Save these fields as a template…"))
      )
    );
  }

  // ── options and workspace context ──────────────────────────────────────────

  function options() {
    const select = (label, key, items, value) =>
      h("div", { className: "field" }, h("label", null, label), h("select", { onchange: (e) => (flush(), send({ type: "setOptions", [key]: e.target.value })) }, ...items.map((i) => h("option", { value: i.id, selected: i.id === value }, i.label))));
    return h("div", { className: "filters" }, select("Prompt for", "agent", state.agents, state.agent), select("Detail", "detail", state.details, state.detail));
  }

  function check(key, text, meta, enabled) {
    const on = Boolean(state.choices[key]);
    return h(
      "label",
      { className: `check${enabled ? "" : " off"}` },
      h("input", { type: "checkbox", checked: on, onchange: (e) => (flush(), send({ type: "setOptions", choices: { [key]: e.target.checked } })) }),
      h("span", { className: "grow" }, h("span", null, text), meta ? h("span", { className: "muted small meta" }, meta) : null)
    );
  }

  function context() {
    const f = state.facts;
    const st = f.stack;
    const sel = f.selection;
    const files = state.related;
    return h(
      "div",
      { className: "stack ctx" },
      h("div", { className: "section-title" }, "Workspace context", h("span", { className: "row" }, h("button", { className: "secondary icon", title: "Look at the editor and the folder again", onclick: act({ type: "refreshFacts" }) }, "↻"))),
      h("p", { className: "muted small" }, "Nothing is added unless it is ticked. The prompt links files; it never pastes whole files."),
      !f.folder ? h("p", { className: "muted small" }, "Open your code folder in VS Code to include its files and stack.") : null,
      check("selection", "Selected code", sel ? `${sel.path}, lines ${sel.startLine}–${sel.endLine}${sel.truncated ? " (long: the start is used)" : ""}` : "Select code in the editor first", true),
      check("activeFile", "Active file", f.activeFile ? f.activeFile.path : "No file is open", true),
      check("relatedFiles", `Related files${files.length ? ` (${files.length})` : ""}`, files.length ? "" : "Add the files that matter", true),
      h(
        "div",
        { className: "chips" },
        ...files.map((p) => h("span", { className: "chip", title: p }, h("span", { className: "mono" }, p), h("button", { className: "x", "aria-label": `Remove ${p}`, onclick: act({ type: "removeFile", path: p }) }, "✕"))),
        h("button", { className: "secondary add", onclick: act({ type: "addFiles" }) }, "+ Add files…")
      ),
      check("diagnostics", "Errors and warnings in the active file", f.diagnostics ? `${f.diagnostics} reported by VS Code` : "None right now", true),
      check("stack", "Tech stack and commands", st && st.stack.length ? st.stack[0] + (st.stack.length > 1 ? ` (+${st.stack.length - 1} more)` : "") : "Nothing detected", true),
      check("patterns", "Structure and project guidance", st && (st.layout.length || st.guidance.length) ? [st.guidance.length ? st.guidance.join(", ") : "", st.layout.length ? `${st.layout.length} folders and patterns` : ""].filter(Boolean).join(" · ") : "Nothing detected", true),
      st && (st.stack.length || st.layout.length || st.commands.length)
        ? h(
            "details",
            null,
            h("summary", { className: "small muted" }, "See what was detected"),
            h(
              "ul",
              { className: "plain small mono" },
              ...st.stack.map((s) => h("li", null, s)),
              ...st.commands.map((c) => h("li", null, `${c.command} — ${c.where} (${c.purpose})`)),
              ...st.layout.map((s) => h("li", null, s))
            )
          )
        : null
    );
  }

  function source() {
    if (!state.source) return null;
    return h("div", { className: "source row between" }, h("span", { className: "small" }, "Includes the details from ", h("strong", null, state.source.label)), link("Detach", act({ type: "detachSource" })));
  }

  // ── the prompt ─────────────────────────────────────────────────────────────

  function actions() {
    return h(
      "div",
      { className: "stack" },
      state.missing.length ? h("p", { className: "error small", role: "alert" }, `Fill in: ${state.missing.join(", ")}.`) : null,
      h("div", { className: "row" }, h("button", { className: "grow-btn", onclick: act({ type: "generate" }) }, state.prompt ? "Regenerate prompt" : "Generate prompt"), h("button", { className: "secondary", onclick: act({ type: "clear" }), title: "Empty the fields and the prompt" }, "Clear"))
    );
  }

  const words = (s) => (s.trim() ? s.trim().split(/\s+/).length : 0);

  function preview() {
    if (!state.prompt) return h("p", { className: "muted small" }, "Your prompt appears here, ready to copy into Claude Code, Cursor, Copilot, Windsurf or ChatGPT.");
    const text = ui.editing ? ui.text : state.prompt;
    return h(
      "div",
      { className: "card stack preview" },
      h(
        "div",
        { className: "row between" },
        h("strong", null, "Your prompt"),
        h("span", { className: "badges" }, state.stale ? pill("Out of date", "warn", "The inputs changed after this was generated. Regenerate to update it.") : null, state.edited || ui.editing ? pill("Edited", "info") : null, pill(`~${Math.ceil(text.length / 4).toLocaleString()} tokens`, "neutral", `${words(text).toLocaleString()} words`))
      ),
      state.stale ? h("p", { className: "small warn-text" }, state.edited ? "You changed the inputs. Regenerating replaces your edits." : "You changed the inputs. Regenerate to update the prompt.") : null,
      state.warnings.length ? h("ul", { className: "warning-list small" }, ...state.warnings.map((w) => h("li", null, w))) : null,
      ui.editing
        ? h("textarea", { id: "prompt-edit", className: "prompt-edit mono", rows: "20", spellcheck: "false", value: ui.text, oninput: (e) => ((ui.text = e.target.value), later()) })
        : h("pre", { className: "prompt", tabindex: "0", "aria-label": "Generated prompt" }, state.prompt),
      h(
        "div",
        { className: "row wrap" },
        h("button", { className: "grow-btn", onclick: () => (flush(), send({ type: "copy" })) }, ui.copied ? "Copied ✓" : "Copy prompt"),
        ui.editing
          ? h("button", { className: "secondary", onclick: () => (flush(), (ui.editing = false), render()) }, "Done editing")
          : h("button", { className: "secondary", onclick: () => ((ui.editing = true), (ui.text = state.prompt), render(), (document.getElementById("prompt-edit") || {}).focus && document.getElementById("prompt-edit").focus()) }, "Edit")
      ),
      h("p", { className: "small muted", role: "status", "aria-live": "polite" }, ui.copied ? "Copied to the clipboard. Paste it into your AI assistant." : "Paste it into your AI assistant's chat.")
    );
  }

  // ── drawing ────────────────────────────────────────────────────────────────

  function render() {
    if (!state) return;
    const active = document.activeElement;
    const focusId = active && active.id;
    const sel = active && "selectionStart" in active ? [active.selectionStart, active.selectionEnd] : null;
    const scroll = document.scrollingElement ? document.scrollingElement.scrollTop : 0;

    // The form is only drawn again when its values were replaced (a category,
    // a bug report, Clear, a template): never while somebody is typing in it.
    const key = `${state.category}:${state.rev}`;
    const keepForm = key === formKey && document.getElementById("form");
    const oldForm = keepForm ? document.getElementById("form") : null;
    if (oldForm) oldForm.remove();
    formKey = key;

    app.replaceChildren(
      h("div", { className: "row between header" }, h("strong", null, "Prompt generator"), pill("Works offline", "good", "Prompts are built here, on your machine. Nothing is sent to ServiceDesk4u or to an AI provider.")),
      h(
        "div",
        { className: "stack" },
        picker(),
        source(),
        oldForm || form(),
        templates(),
        options(),
        context(),
        actions(),
        preview()
      )
    );
    markMissing();
    if (focusId) {
      const el = document.getElementById(focusId);
      if (el) {
        el.focus();
        if (sel && "setSelectionRange" in el && el.type !== "checkbox") el.setSelectionRange(sel[0], sel[1]);
      }
    }
    if (document.scrollingElement) document.scrollingElement.scrollTop = scroll;
  }

  window.addEventListener("message", (e) => {
    const m = e.data;
    if (!m) return;
    if (m.type === "state") {
      // A prompt generated anew ends editing: the edits were replaced.
      if (ui.editing && !m.edited && m.prompt !== (state && state.prompt)) ui.editing = false;
      state = m;
      render();
    } else if (m.type === "copied") {
      ui.copied = true;
      clearTimeout(ui.copiedTimer);
      ui.copiedTimer = setTimeout(() => ((ui.copied = false), render()), 2500);
      render();
    }
  });
  send({ type: "ready" });
})();
