// media/prompts.js — the Prompt generator view. Plain DOM, no framework.
// The state lives in the extension (src/prompts/session.ts); this file draws it
// and sends what the person does. Everything that comes from the model, a bug
// report or the workspace goes in through textContent, never innerHTML.
(function () {
  const vscode = acquireVsCodeApi();
  const app = document.getElementById("app");
  let state = null;

  // Draft text the extension hasn't seen yet, and what only this view tracks.
  const ui = { pending: {}, timer: null, editing: false, text: "", copied: false, copiedTimer: null, ctxOpen: true, linkSearch: "", linkSel: [] };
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

  // ── link a bug, feature or ticket ──────────────────────────────────────────

  const MAX_LINKS_SHOWN = 100;
  const MAX_LINKS_PICKED = 10; // keep in step with MAX_COMBINED in src/prompts/sources.ts

  // Ticked rows are kept while you search and scroll; they are forgotten when the
  // picker closes or you change kind or project.
  function toggleLink(id) {
    const at = ui.linkSel.indexOf(id);
    if (at >= 0) ui.linkSel.splice(at, 1);
    else if (ui.linkSel.length < MAX_LINKS_PICKED) ui.linkSel.push(id);
    renderLinkList();
  }

  function linkItems() {
    const l = state.link;
    const q = ui.linkSearch.trim().toLowerCase();
    // A reload may have dropped items that were ticked.
    if (!l.loading && l.items.length) ui.linkSel = ui.linkSel.filter((id) => l.items.some((i) => i.id === id));
    const busy = l.picking.length > 0;
    const full = ui.linkSel.length >= MAX_LINKS_PICKED;
    const all = l.items.filter((i) => !q || [i.code, i.title, i.status, i.meta, i.findings || ""].some((t) => t.toLowerCase().includes(q)));
    const rows = all.slice(0, MAX_LINKS_SHOWN).map((i) => {
      const on = ui.linkSel.includes(i.id);
      return h(
        "div",
        { className: `link-row${on ? " on" : ""}` },
        h("input", { type: "checkbox", className: "link-check", checked: on, disabled: busy || (full && !on), "aria-label": `Select ${i.code}`, title: full && !on ? `Up to ${MAX_LINKS_PICKED} at a time` : "Tick several to build one prompt for all of them", onchange: () => toggleLink(i.id) }),
        h(
          "button",
          // With nothing ticked a click picks this one; once something is ticked it ticks or unticks, like a mail list.
          { className: "link-item", disabled: busy, title: `${i.code}: ${i.title}`, onclick: () => (ui.linkSel.length ? toggleLink(i.id) : (flush(), send({ type: "linkPick", kind: l.kind, id: i.id }))) },
          h("span", { className: "link-title" }, h("strong", null, i.code), " ", i.title),
          h("span", { className: "row wrap link-meta" }, h("span", { className: "muted small" }, [i.status, i.meta].filter(Boolean).join(" · ")), i.findings ? pill(i.findings, "good", "An agent already looked at this: its findings go into the prompt") : null, l.picking.includes(i.id) ? pill("Getting the details…", "info") : null)
        )
      );
    });
    if (l.loading && !l.items.length) return [h("progress")];
    if (!l.items.length) return [h("p", { className: "muted small" }, l.error ? "" : `No ${l.kinds.find((k) => k.id === l.kind).label.toLowerCase()} in this project.`)];
    if (!rows.length) return [h("p", { className: "muted small" }, "Nothing matches.")];
    if (all.length > rows.length) rows.push(h("p", { className: "muted small" }, `${all.length - rows.length} more. Type to narrow the list.`));
    return rows;
  }

  // Under the list: what is ticked, and the button that uses it.
  function linkFoot() {
    const l = state.link;
    const n = ui.linkSel.length;
    if (!n) return l.items.length > 1 ? [h("p", { className: "muted small" }, "Tick several to build one prompt for all of them.")] : [];
    const busy = l.picking.length > 0;
    const kind = l.kinds.find((k) => k.id === l.kind);
    return [
      h(
        "div",
        { className: "row between link-foot" },
        h("span", { className: "small" }, `${n} selected`, n >= MAX_LINKS_PICKED ? h("span", { className: "muted" }, " (the most)") : null),
        h("span", { className: "row" }, link("Clear", () => ((ui.linkSel = []), renderLinkList())), h("button", { disabled: busy, onclick: () => (flush(), send({ type: "linkPickMany", kind: l.kind, ids: ui.linkSel.slice() })) }, busy ? "Getting the details…" : n === 1 ? "Generate prompt" : `Generate one prompt for ${n} ${kind ? kind.label.toLowerCase() : "items"}`))
      ),
    ];
  }

  function renderLinkList() {
    const holder = document.getElementById("link-list");
    if (holder && state.link) holder.replaceChildren(...linkItems());
    const foot = document.getElementById("link-foot");
    if (foot && state.link) foot.replaceChildren(...linkFoot());
  }

  function linker() {
    const l = state.link;
    if (!l) return null;
    if (!l.open) {
      ui.linkSearch = ""; // a new visit starts with the whole list
      ui.linkSel = [];
      return h("button", { className: "secondary link-open", title: "Start from a bug, feature request or ticket in ServiceDesk4u, with what the agents found about it", onclick: act({ type: "linkOpen" }) }, state.source ? "🔗 Link a different bug, feature or ticket…" : "🔗 Link a bug, feature or ticket…");
    }
    const head = h(
      "div",
      { className: "row between" },
      h("strong", null, "Link from ServiceDesk4u"),
      h("span", { className: "row" }, l.signedIn ? h("button", { className: "secondary icon", title: "Load the lists again", disabled: l.loading, onclick: act({ type: "linkReload" }) }, "↻") : null, h("button", { className: "secondary icon", "aria-label": "Close", title: "Close", onclick: act({ type: "linkClose" }) }, "✕"))
    );
    if (!l.signedIn) {
      return h(
        "div",
        { className: "card stack linkbox" },
        head,
        h("p", { className: "small muted" }, "Sign in to pick a bug, feature request or ticket and fill the prompt from it. Prompts you write by hand work signed out."),
        h("div", null, h("button", { onclick: act({ type: "linkSignIn" }) }, "Sign in to ServiceDesk4u"))
      );
    }
    return h(
      "div",
      { className: "card stack linkbox" },
      head,
      l.projects.length > 1
        ? h("select", { "aria-label": "Project", onchange: (e) => ((ui.linkSearch = ""), (ui.linkSel = []), send({ type: "linkProject", projectId: e.target.value })) }, ...l.projects.map((p) => h("option", { value: p.id, selected: p.id === l.projectId }, p.name)))
        : null,
      h(
        "div",
        { className: "seg", role: "group", "aria-label": "What to link" },
        ...l.kinds.map((k) => h("button", { className: k.id === l.kind ? "on" : "", "aria-pressed": k.id === l.kind ? "true" : "false", onclick: () => ((ui.linkSearch = ""), (ui.linkSel = []), send({ type: "linkKind", kind: k.id })) }, k.label))
      ),
      h("input", { id: "link-search", type: "search", placeholder: "Search by code, title or status…", value: ui.linkSearch, oninput: (e) => ((ui.linkSearch = e.target.value), renderLinkList()) }),
      h("div", { className: "link-list", id: "link-list" }, ...linkItems()),
      h("div", { className: "stack link-foot-box", id: "link-foot" }, ...linkFoot()),
      l.error ? h("p", { className: "error small", role: "alert" }, l.error) : null,
      h("p", { className: "muted small" }, "The prompt gets the details and what the agents found in your code. It is built here; nothing is sent to an AI provider.")
    );
  }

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
    const s = state.source;
    if (!s) return null;
    // "Earlier investigation (ServiceDesk4u bug agent)" → "Earlier investigation"
    const parts = (s.includes || []).map((t) => t.replace(/\s*\(.*\)\s*$/, ""));
    return h(
      "div",
      { className: "source stack tight" },
      h("div", { className: "row between" }, h("span", { className: "small" }, "Includes the details from ", h("strong", null, s.label)), link("Detach", act({ type: "detachSource" }))),
      parts.length ? h("div", { className: "small muted" }, parts.join(" · ")) : null,
      ...(s.notes || []).map((n) => h("div", { className: "small warn-text" }, n))
    );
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
        linker(),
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
    if (document.getElementById("link-list")) renderLinkList();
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
