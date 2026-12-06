// media/chat.js — the AI chat view. Plain DOM, no framework.
// The state lives in the extension (src/chat/session.ts); this file draws it
// and sends what the developer does. Everything that comes from the model or
// the workspace goes in through textContent, never innerHTML: replies are
// Markdown, turned into DOM nodes here.
(function () {
  const vscode = acquireVsCodeApi();
  const app = document.getElementById("app");
  let state = null;
  const saved = vscode.getState() || {};
  // What only this view tracks: the draft, which step lists are open, whether to keep scrolled to the bottom.
  const ui = { draft: saved.draft || "", lastSent: "", openSteps: {}, stick: true };
  const parts = {}; // the composer, built once so typing is never interrupted by a redraw

  const send = (msg) => vscode.postMessage(msg);
  const keep = () => vscode.setState({ draft: ui.draft });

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
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const delta = (added, removed) => h("span", { className: "delta small" }, h("span", { className: "add" }, `+${added}`), " ", h("span", { className: "del" }, `−${removed}`));

  // ── Markdown, as DOM ────────────────────────────────────────────────────────

  // `server/auth/login.ts:42` in a reply opens the file at that line.
  const CODE_FILE = /\.(?:[cm]?[jt]sx?|json|md|css|scss|less|html?|py|go|rs|java|kt|cs|rb|php|sql|ya?ml|toml|vue|svelte|xml|sh|txt|prisma|graphql)$/i;
  function fileRef(code) {
    const m = /^(?:\.\/)?([\w@.\-/]+?)(?::(\d+)(?:[-–]\d+)?)?$/.exec(code.trim());
    if (!m || m[1].startsWith("/") || m[1].includes("//")) return null;
    // A path in a folder with an extension (src/app.ts), or a code file's name (package.json).
    const file = m[1];
    if (!/\.[A-Za-z0-9]+$/.test(file) || (!file.includes("/") && !CODE_FILE.test(file))) return null;
    return { path: file, line: m[2] ? parseInt(m[2], 10) : undefined };
  }

  function inline(text) {
    const out = [];
    const re = /(`[^`\n]+`|\*\*[^*\n]+\*\*)/g;
    let last = 0;
    let m;
    while ((m = re.exec(text))) {
      if (m.index > last) out.push(text.slice(last, m.index));
      const tok = m[0];
      if (tok.startsWith("`")) {
        const code = tok.slice(1, -1);
        const ref = fileRef(code);
        out.push(ref ? link(h("code", null, code), () => send({ type: "openFile", path: ref.path, line: ref.line }), { className: "code-link", title: `Open ${ref.path}` }) : h("code", null, code));
      } else {
        out.push(h("strong", null, tok.slice(2, -2)));
      }
      last = m.index + tok.length;
    }
    if (last < text.length) out.push(text.slice(last));
    return out;
  }

  const BULLET = /^\s*[-*]\s+/;
  const NUMBER = /^\s*\d+[.)]\s+/;
  const FENCE = /^\s*```/;
  const HEADING = /^(#{1,4})\s+(.*)$/;

  function markdown(src) {
    const nodes = [];
    const lines = String(src || "").replace(/\r\n/g, "\n").split("\n");
    let i = 0;
    const list = (marker, tag) => {
      const items = [];
      while (i < lines.length && marker.test(lines[i])) {
        let item = lines[i].replace(marker, "");
        i++;
        // A wrapped line of the same item.
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !BULLET.test(lines[i]) && !NUMBER.test(lines[i])) item += ` ${lines[i++].trim()}`;
        items.push(h("li", null, ...inline(item)));
      }
      nodes.push(h(tag, { className: "md-list" }, ...items));
    };
    while (i < lines.length) {
      const line = lines[i];
      if (FENCE.test(line)) {
        const body = [];
        i++;
        while (i < lines.length && !FENCE.test(lines[i])) body.push(lines[i++]);
        i++;
        nodes.push(h("pre", { className: "md-code" }, h("code", null, body.join("\n"))));
      } else if (!line.trim()) {
        i++;
      } else if (HEADING.test(line)) {
        nodes.push(h("p", { className: "md-h" }, ...inline(HEADING.exec(line)[2])));
        i++;
      } else if (BULLET.test(line)) {
        list(BULLET, "ul");
      } else if (NUMBER.test(line)) {
        list(NUMBER, "ol");
      } else {
        const p = h("p", { className: "md-p" });
        let first = true;
        while (i < lines.length && lines[i].trim() && !FENCE.test(lines[i]) && !HEADING.test(lines[i]) && !BULLET.test(lines[i]) && !NUMBER.test(lines[i])) {
          if (!first) p.append(h("br"));
          p.append(...inline(lines[i++]));
          first = false;
        }
        nodes.push(p);
      }
    }
    return nodes;
  }

  // ── messages ───────────────────────────────────────────────────────────────

  const VERB = { list_dir: "Looked in", read_file: "Read", grep: "Searched", write_file: "Created", edit_file: "Edited", reply: "Replied" };

  function stepLine(s) {
    return h("li", null, h("span", null, s.thought || VERB[s.action] || s.action), s.target ? h("div", { className: "step-target muted" }, `${VERB[s.action] || s.action} `, h("code", null, s.target)) : null);
  }

  function stepsBlock(m) {
    const working = m.status === "working";
    if (!m.steps.length) return working ? h("p", { className: "muted small thinking" }, "Thinking…") : null;
    const open = Boolean(ui.openSteps[m.id]);
    const label = working ? `Working… step ${m.stepsUsed}` : `Worked for ${plural(m.stepsUsed, "step")}`;
    const now = m.steps[m.steps.length - 1];
    return h(
      "div",
      { className: "steps" },
      link(`${open ? "▾" : "▸"} ${label}`, () => ((ui.openSteps[m.id] = !open), render()), { className: "steps-toggle small" }),
      open ? h("ol", { className: "step-list small" }, ...m.steps.map(stepLine)) : working ? h("p", { className: "step-now small" }, now.thought || `${VERB[now.action] || now.action} ${now.target}`) : null
    );
  }

  function pendingCard(p) {
    return h(
      "div",
      { className: "card pending stack" },
      h("div", { className: "row between" }, h("strong", { className: "small path-line" }, p.kind === "create" ? "Create " : "Change ", h("code", null, p.path)), delta(p.added, p.removed)),
      p.why ? h("p", { className: "small" }, p.why) : null,
      p.dirty === true ? h("p", { className: "small warn-text" }, "This file has uncommitted changes: the edit goes on top of them.") : null,
      p.dirty === null ? h("p", { className: "small muted" }, "This folder isn't a git repository, so Undo here is the only way back.") : null,
      h(
        "div",
        { className: "row wrap" },
        h("button", { onclick: () => send({ type: "approve", id: p.id }) }, p.kind === "create" ? "Create file" : "Apply"),
        h("button", { className: "secondary", onclick: () => send({ type: "reject", id: p.id }) }, "Reject"),
        link("Show diff", () => send({ type: "showPending" }))
      ),
      link("Apply this and the rest without asking", () => send({ type: "approveAll", id: p.id }), { className: "small" })
    );
  }

  function changesCard(m) {
    if (!m.changes.length) return null;
    // `live`: the file before and after is still known (not in a chat reopened after VS Code closed).
    const live = m.changes.filter((c) => !c.undone && c.live);
    const gone = m.changes.some((c) => !c.undone && !c.live);
    const canUndo = !state.running;
    return h(
      "div",
      { className: "card changes" },
      h(
        "div",
        { className: "row between" },
        h("strong", { className: "small" }, `Changed ${plural(m.changes.length, "file")}`),
        canUndo && live.length > 1 ? link("Undo all", () => send({ type: "undoAll", messageId: m.id }), { className: "small" }) : null
      ),
      ...m.changes.map((c) =>
        h(
          "div",
          { className: `change-row${c.undone ? " undone" : ""}` },
          link(c.path, () => send({ type: "openFile", path: c.path }), { className: "file", title: c.undone ? `${c.path} (undone)` : `Open ${c.path}` }),
          c.kind === "create" ? pill("new", "info", "A new file") : null,
          delta(c.added, c.removed),
          h("span", { className: "grow" }),
          c.undone
            ? h("span", { className: "muted small" }, "undone")
            : c.live
              ? [link("Review", () => send({ type: "review", messageId: m.id, path: c.path }), { className: "small", title: "Show what changed as a diff" }), canUndo ? link("Undo", () => send({ type: "undo", messageId: m.id, path: c.path }), { className: "small", title: "Put the file back as it was before this reply" }) : null]
              : null
        )
      ),
      gone ? h("p", { className: "muted small" }, "VS Code was closed since this reply, so Review and Undo aren't available for it. Your source control shows these changes.") : null
    );
  }

  function agentMessage(m, isLast) {
    return h(
      "div",
      { className: `msg agent ${m.status}` },
      stepsBlock(m),
      m.retry ? h("p", { className: "small warn-text" }, m.retry) : null,
      isLast && state.pending ? pendingCard(state.pending) : null,
      m.reply ? h("div", { className: "reply" }, ...markdown(m.reply)) : null,
      m.notice ? h("p", { className: "muted small" }, m.notice) : null,
      m.error ? h("p", { className: "error small" }, m.error) : null,
      changesCard(m),
      m.rejected.length ? h("p", { className: "muted small" }, `You rejected the change to ${m.rejected.join(", ")}.`) : null,
      m.status !== "working" && m.stepsUsed ? h("p", { className: "muted small foot" }, `${plural(m.stepsUsed, "step")}${m.credits ? ` · ${m.credits.toLocaleString("en-US")} tokens` : ""}`) : null
    );
  }

  function userMessage(m) {
    return h("div", { className: "msg user" }, h("div", { className: "bubble" }, m.text), m.context ? h("div", { className: "muted small ctx" }, `with ${m.context}`) : null);
  }

  const EXAMPLES = [
    "Explain how sign-in works, from the API to the database",
    "Where is the email sent when a ticket is closed?",
    "Add input validation to the selected function",
    "Rename this function everywhere it's used",
  ];

  function setDraft(text) {
    parts.input.value = text;
    ui.draft = text;
    keep();
    parts.input.focus();
  }

  function empty() {
    return h(
      "div",
      { className: "empty stack" },
      h("p", null, "Ask about this code, or ask for a change. The agent reads the files it needs, then answers or edits them."),
      h("div", { className: "examples" }, ...EXAMPLES.map((t) => h("button", { className: "secondary example", onclick: () => setDraft(t) }, t))),
      h(
        "p",
        { className: "muted small" },
        state.autoApply
          ? "Changes are written straight away, and each reply lists them to review or undo."
          : "You approve every change as a diff before it is written. Each reply lists what it changed, to review or undo."
      )
    );
  }

  function head() {
    const projects = state.projects;
    const picker =
      projects.length > 1
        ? h(
            "select",
            { "aria-label": "Project", title: "The ServiceDesk4u project the chat runs for", disabled: state.running, onchange: (e) => send({ type: "project", projectId: e.target.value }) },
            ...projects.map((p) => h("option", { value: p.id, selected: p.id === state.projectId }, p.name))
          )
        : projects.length === 1
          ? h("span", { className: "muted small", title: "The ServiceDesk4u project the chat runs for" }, projects[0].name)
          : null;
    const inHistory = Boolean(state.history);
    const actions = h(
      "div",
      { className: "row head-actions" },
      inHistory
        ? link("Back to chat", () => send({ type: "history", open: false }), { className: "small" })
        : state.folder
          ? link("History", () => send({ type: "history", open: true }), { className: "small", title: "Earlier chats in this folder" })
          : null,
      !inHistory && state.messages.length && !state.running ? link("New chat", () => send({ type: "newChat" }), { className: "small" }) : null
    );
    return h(
      "div",
      { className: "chat-head stack" },
      h("div", { className: "row between" }, h("strong", null, inHistory ? "Earlier chats" : "AI chat"), actions),
      picker && !inHistory ? h("div", { className: "row small" }, h("span", { className: "muted" }, "Project"), picker) : null
    );
  }

  // ── the history ────────────────────────────────────────────────────────────

  function ago(ms) {
    const min = Math.floor(Math.max(0, Date.now() - ms) / 60000);
    if (min < 1) return "just now";
    if (min < 60) return `${min} min ago`;
    const hours = Math.floor(min / 60);
    if (hours < 24) return `${hours} h ago`;
    const days = Math.floor(hours / 24);
    if (days === 1) return "yesterday";
    if (days < 7) return `${days} days ago`;
    return new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: days > 300 ? "numeric" : undefined });
  }

  function historyRow(c) {
    const locked = state.running && !c.current; // can't switch chats while a reply is running
    const meta = [plural(c.messages, "message"), c.files ? `${plural(c.files, "file")} changed` : "", ago(c.updated)].filter(Boolean).join(" · ");
    return h(
      "div",
      { className: `history-row${c.current ? " current" : ""}` },
      h(
        "div",
        { className: "history-main" },
        locked
          ? h("span", { className: "history-title" }, c.title)
          : link(c.title, () => send({ type: "openChat", id: c.id }), { className: "history-title", title: c.current ? "Back to this chat" : "Open this chat and carry on" }),
        h("div", { className: "muted small" }, meta)
      ),
      c.current ? pill("open", "info", "The chat on screen") : null,
      c.current && state.running ? null : link("Delete", () => send({ type: "deleteChat", id: c.id }), { className: "small", title: "Delete this chat. The changes it made stay in your files." })
    );
  }

  function historyList() {
    if (!state.folder) return h("div", { className: "msgs" }, h("p", { className: "muted" }, "Open a folder to see its earlier chats."));
    const items = state.history;
    if (!items.length) {
      return h(
        "div",
        { className: "msgs" },
        h("p", { className: "muted" }, `No earlier chats in ${state.folder} yet.`),
        h("p", { className: "muted small" }, "A chat is kept here from its first message, so you can come back to it and carry on.")
      );
    }
    return h(
      "div",
      { className: "msgs history" },
      ...items.map(historyRow),
      state.running ? h("p", { className: "muted small" }, "Wait for the reply to finish, or stop it, to open another chat.") : null,
      h(
        "div",
        { className: "history-foot stack" },
        h("p", { className: "muted small" }, `Kept on this computer for ${state.folder}, the latest 50. Review and Undo on an old reply work until VS Code is closed.`),
        state.running ? null : h("div", null, link("Delete all", () => send({ type: "deleteAllChats" }), { className: "small" }))
      )
    );
  }

  function notices() {
    const out = [];
    if (state.signedIn === false) {
      out.push(
        h(
          "div",
          { className: "card stack" },
          h("p", null, "Sign in to ServiceDesk4u to use the AI chat. It runs on your organisation's AI key, for one of your projects."),
          h("div", null, h("button", { onclick: () => send({ type: "signIn" }) }, "Sign in"))
        )
      );
    } else if (state.signedIn && !state.projects.length) {
      out.push(h("p", { className: "muted small" }, "You aren't in a ServiceDesk4u project yet. Ask a team lead to add you to one."));
    }
    if (!state.folder) out.push(h("p", { className: "muted" }, "Open a folder: the AI chat works on the code in it."));
    return out;
  }

  // ── the composer ───────────────────────────────────────────────────────────

  function submit() {
    if (!state || state.running) return;
    const text = parts.input.value.trim();
    if (!text) return;
    ui.lastSent = text;
    ui.draft = "";
    parts.input.value = "";
    keep();
    ui.stick = true;
    send({ type: "send", text });
  }

  function buildComposer() {
    parts.input = h("textarea", {
      id: "chat-input",
      rows: 3,
      placeholder: "Ask about the code, or ask for a change…",
      "aria-label": "Message",
      value: ui.draft,
      oninput: (e) => ((ui.draft = e.target.value), keep()),
      onkeydown: (e) => {
        if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          submit();
        }
      },
    });
    parts.editorBox = h("input", { type: "checkbox", onchange: (e) => send({ type: "setIncludeEditor", on: e.target.checked }) });
    parts.editorText = h("span", null);
    parts.editorLabel = h("label", { className: "check small", title: "Send the open file's path and the selected code with your message" }, parts.editorBox, parts.editorText);
    parts.autoBox = h("input", { type: "checkbox", onchange: (e) => send({ type: "setAutoApply", on: e.target.checked }) });
    parts.autoLabel = h("label", { className: "check small", title: "Off: you approve each change as a diff first. On: changes are written straight away; each reply lists them to review or undo." }, parts.autoBox, "Apply changes without asking");
    parts.button = h("button", { onclick: () => (state && state.running ? send({ type: "stop" }) : submit()) }, "Send");
    parts.error = h("p", { className: "error small" });
    parts.root = h(
      "div",
      { className: "composer" },
      parts.error,
      parts.input,
      parts.editorLabel,
      h("div", { className: "row between" }, parts.autoLabel, parts.button),
      h("p", { className: "muted small note" }, "Your messages and the code it reads go to your organisation's AI provider through ServiceDesk4u. It never reads .env files or keys, runs no commands, and commits nothing.")
    );
  }

  function updateComposer() {
    const blocked = state.signedIn === false || !state.folder || (state.signedIn && !state.projects.length);
    parts.input.disabled = blocked;
    parts.button.textContent = state.running ? "Stop" : "Send";
    parts.button.className = state.running ? "secondary" : "";
    parts.button.disabled = !state.running && blocked;
    parts.button.title = state.running ? "Stop after the current step; changes already made stay listed" : "Send (Enter). Shift+Enter for a new line";
    parts.autoBox.checked = state.autoApply;
    parts.editorBox.checked = state.includeEditor;
    parts.editorLabel.hidden = !state.editor;
    if (state.editor) parts.editorText.textContent = `Include ${state.editor.label}${state.editor.detail ? ` (${state.editor.detail})` : ""}`;
    parts.error.textContent = state.error;
    parts.error.hidden = !state.error;
    // A message the extension didn't take (not signed in, no folder): give it back.
    if (state.error && ui.lastSent && !parts.input.value) {
      const users = state.messages.filter((m) => m.role === "user");
      if (!users.length || users[users.length - 1].text !== ui.lastSent) {
        parts.input.value = ui.lastSent;
        ui.draft = ui.lastSent;
        keep();
      }
    }
    if (state.running) ui.lastSent = "";
  }

  // ── drawing ────────────────────────────────────────────────────────────────

  function render() {
    if (!state) return;
    if (!parts.root) buildComposer();
    // Opening the history, or another chat: start at the top of the list, or the end of the chat.
    const mode = state.history ? "history" : `chat:${state.chatId}`;
    const switched = mode !== ui.mode;
    ui.mode = mode;
    if (state.history) {
      app.replaceChildren(head(), historyList(), parts.root);
      parts.root.hidden = true;
      if (switched) window.scrollTo(0, 0);
      return;
    }
    parts.root.hidden = false;
    if (switched) ui.stick = true;
    const msgs = state.messages;
    const lastAgent = [...msgs].reverse().find((m) => m.role === "agent");
    const list = h(
      "div",
      { className: "msgs" },
      ...(msgs.length ? msgs.map((m) => (m.role === "user" ? userMessage(m) : agentMessage(m, m === lastAgent))) : state.signedIn !== false && state.folder ? [empty()] : [])
    );
    if (state.signedIn === null && !msgs.length) list.prepend(h("p", { className: "muted small" }, "Checking your sign-in…"));
    app.replaceChildren(head(), ...notices(), list, parts.root);
    updateComposer();
    if (ui.stick) window.scrollTo(0, document.body.scrollHeight);
  }

  window.addEventListener("scroll", () => {
    const el = document.scrollingElement || document.documentElement;
    ui.stick = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
  });

  window.addEventListener("message", (e) => {
    const msg = e.data;
    if (msg && msg.type === "state") {
      state = msg;
      render();
    }
  });

  send({ type: "ready" });
})();
