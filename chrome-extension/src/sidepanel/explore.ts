// src/sidepanel/explore.ts
// The Explore tab: three ways to test the page beside the panel.
//   - An exploratory session: a charter and a timebox; notes typed as note /
//     bug / question / idea while you test; pages, steps, errors and
//     screenshots gathered on their own (background/explore.ts). Ending it
//     opens the session report.
//   - Record a flow: what you do becomes a test case and Cypress/Playwright
//     code (background/flow.ts, flow.html).
//   - An accessibility check of the page (background/a11y.ts, a11y.html).
// Plus the recent ones of each, to reopen.
import { BROWSER } from "../shared/browser";
import type { Client } from "../shared/api";
import { listItems } from "../shared/captureStore";
import { clear, h, openTab, timeAgo } from "../shared/dom";
import { send } from "../shared/messages";
import type { A11yScan, ExploreSession, Flow, SessionNoteKind } from "../shared/types";
import { activeTab, confirmInline, plural, projectPicker, segmentBar } from "./ui";

const SESSION_KEY = "explore:active"; // chrome.storage.local, see background/explore.ts
const FLOW_KEY = "flow:active"; // chrome.storage.session, see background/flow.ts
const MAX_FLOW_ACTIONS = 150;
const NOTE_KINDS: { kind: SessionNoteKind; label: string; hint: string }[] = [
  { kind: "note", label: "📝 Note", hint: "What you tried, what you saw" },
  { kind: "bug", label: "🐞 Bug", hint: "Something broken: you can report it after the session" },
  { kind: "question", label: "❓ Question", hint: "Something to ask the team" },
  { kind: "idea", label: "💡 Idea", hint: "Something to try next, or an improvement" },
];
const EVENT_ICON: Record<string, string> = { note: "📝", bug: "🐞", question: "❓", idea: "💡", page: "🌐", step: "👆", error: "⚠", request: "⛔", shot: "📸", start: "▶", end: "■" };

export function mountExplore(pane: HTMLElement, client: Client): void {
  const sessionBox = h("section", { class: "card stack" });
  const flowBox = h("section", { class: "card stack" });
  const a11yBox = h("section", { class: "card stack" });
  const recentBox = h("section", { class: "stack" });
  clear(pane, h("div", { class: "stack" }, sessionBox, flowBox, a11yBox, recentBox));

  let session: ExploreSession | null = null;
  let flow: Flow | null = null;
  let tick: ReturnType<typeof setInterval> | undefined;
  let draft = ""; // what's typed in the note box survives repaints
  let kind: SessionNoteKind = "note";

  const load = async () => {
    session = ((await chrome.storage.local.get(SESSION_KEY))[SESSION_KEY] as ExploreSession | undefined) ?? null;
    flow = ((await chrome.storage.session.get(FLOW_KEY))[FLOW_KEY] as Flow | undefined) ?? null;
  };

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && SESSION_KEY in changes) {
      const was = session?.id;
      session = (changes[SESSION_KEY]!.newValue as ExploreSession | undefined) ?? null;
      if (session && was === session.id) updateSession();
      else paintSession();
      if (!session) void paintRecent();
    }
    if (area === "session" && FLOW_KEY in changes) {
      const was = flow?.id;
      flow = (changes[FLOW_KEY]!.newValue as Flow | undefined) ?? null;
      paintFlow(was !== flow?.id);
      if (!flow) void paintRecent();
    }
  });

  // ── Session ───────────────────────────────────────────────────────────────

  // The live parts, updated in place so typing isn't interrupted.
  let clock: HTMLElement | null = null;
  let bar: HTMLElement | null = null;
  let feed: HTMLElement | null = null;
  let counts: HTMLElement | null = null;

  function paintSession(): void {
    clearInterval(tick);
    clock = bar = feed = counts = null;
    if (!session) return paintSessionStart();
    const s = session;
    const status = h("div");
    const note = h("textarea", { rows: 3, maxlength: 2000, placeholder: NOTE_KINDS.find((k) => k.kind === kind)!.hint });
    note.value = draft;
    note.addEventListener("input", () => (draft = note.value));
    const withShot = h("input", { type: "checkbox", checked: s.autoShots });
    const kinds = h("div", { class: "row wrap", style: "gap:4px" });
    const paintKinds = () =>
      clear(
        kinds,
        NOTE_KINDS.map((k) =>
          h(
            "button",
            {
              class: `small${k.kind === kind ? " on" : ""}`,
              title: k.hint,
              onclick: () => {
                kind = k.kind;
                note.placeholder = k.hint;
                paintKinds();
                note.focus();
              },
            },
            k.label
          )
        )
      );
    paintKinds();
    const add = async () => {
      const text = note.value.trim();
      if (!text) return note.focus();
      addButton.disabled = true;
      const reply = await send({ type: "explore:note", kind, text, shot: withShot.checked });
      addButton.disabled = false;
      clear(status);
      if (!reply.ok) return void status.append(h("div", { class: "notice bad" }, reply.error ?? "Couldn't add the note."));
      draft = note.value = "";
      if (withShot.checked && !reply.shot) status.append(h("div", { class: "notice warn" }, `Note added, without a screenshot: ${BROWSER} couldn't capture this page.`));
      note.focus();
    };
    note.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        void add();
      }
    });
    const addButton = h("button", { class: "primary", onclick: () => void add() }, "Add");
    clock = h("strong", {});
    bar = h("div");
    feed = h("div", { class: "stack", style: "gap:2px" });
    counts = h("span", { class: "muted small" });
    clear(
      sessionBox,
      h("div", { class: "row between" }, h("strong", {}, "🧭 Session running"), clock),
      bar,
      h("div", { class: "small", style: "white-space:pre-wrap" }, s.charter),
      kinds,
      note,
      h("div", { class: "row between" }, h("label", { class: "choice small" }, withShot, "📸 with a screenshot"), h("span", { class: "muted small" }, "Enter adds · Shift+Enter new line"), addButton),
      status,
      counts,
      feed,
      h(
        "div",
        { class: "row" },
        h(
          "button",
          {
            onclick: async () => {
              const r = await send({ type: "explore:shot" });
              clear(status);
              if (!r.ok) status.append(h("div", { class: "notice warn" }, r.error ?? "No screenshot."));
            },
          },
          "📸 Screenshot"
        ),
        h(
          "button",
          {
            class: "grow ok",
            onclick: async () => {
              const r = await send({ type: "explore:end" });
              if (!r.ok) status.append(h("div", { class: "notice bad" }, r.error));
            },
          },
          "■ End session and see the report"
        ),
        h("button", { class: "link small", onclick: () => confirmInline(sessionBox, "Throw this session away? Its notes and timeline are lost.", "Throw away", () => void send({ type: "explore:discard" })) }, "Discard")
      )
    );
    updateSession();
    tick = setInterval(updateClock, 1000);
  }

  function updateClock(): void {
    if (!session || !clock || !bar) return;
    const spent = Math.max(0, Date.now() - session.createdAt);
    const box = session.timeboxMin * 60_000;
    const mmss = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
    clock.textContent = `${mmss(spent)} / ${session.timeboxMin}:00`;
    clock.style.color = spent > box ? "var(--bad)" : spent > box * 0.85 ? "var(--warn)" : "";
    clear(bar, segmentBar(box, [{ n: Math.min(spent, box), cls: spent > box ? "issue" : spent > box * 0.85 ? "blocked" : "done" }]));
  }

  function updateSession(): void {
    if (!session || !feed || !counts) return;
    updateClock();
    const n = (k: string) => session!.events.filter((e) => e.kind === k).length;
    counts.textContent = `${plural(n("bug"), "bug")} · ${plural(n("question"), "question")} · ${plural(n("idea"), "idea")} · ${plural(n("note"), "note")} · ${plural(n("page"), "page")} · ${plural(n("error") + n("request"), "error")} · ${plural(session.shotCount, "screenshot")}`;
    clear(
      feed,
      session.events
        .slice(-6)
        .reverse()
        .map((e) => h("div", { class: "small ellipsis", title: e.text }, h("span", { class: "muted" }, `${EVENT_ICON[e.kind] ?? "•"} `), e.text))
    );
  }

  function paintSessionStart(): void {
    const charter = h("textarea", { rows: 3, maxlength: 1000, placeholder: "Explore <area> with <resources> to discover <information>\ne.g. Explore checkout with expired cards to discover how payment errors are shown" });
    const timebox = h("select", {}, [15, 30, 45, 60, 90, 120].map((m) => h("option", { value: m }, `${m} min`)));
    timebox.value = "30";
    const shots = h("input", { type: "checkbox", checked: true });
    const projectBox = h("div");
    let projectId: string | null = null;
    void projectPicker(client, projectBox, (id) => (projectId = id));
    const status = h("div");
    const startButton = h("button", { class: "primary block" }, "▶ Start session");
    startButton.addEventListener("click", async () => {
      clear(status);
      if (!charter.value.trim()) return void status.append(h("div", { class: "notice warn" }, "Write a charter first: what you'll explore and what you hope to find out."));
      // Asked straight from the click: Chrome needs the gesture.
      let autoShots = shots.checked;
      if (autoShots) autoShots = await chrome.permissions.request({ origins: ["<all_urls>"] }).catch(() => false);
      const win = await chrome.windows.getCurrent();
      const reply = await send({ type: "explore:start", charter: charter.value, timeboxMin: Number(timebox.value), projectId, autoShots, windowId: win.id! });
      if (!reply.ok) status.append(h("div", { class: "notice bad" }, reply.error ?? "Couldn't start."));
      else if (shots.checked && !autoShots) status.append(h("div", { class: "notice warn" }, `Started without automatic screenshots (${BROWSER}'s permission wasn't given).`));
    });
    clear(
      sessionBox,
      h("strong", {}, "🧭 Exploratory session"),
      h("p", { class: "muted small", style: "margin:0" }, "Test freely against a charter, for a set time. Jot notes as you go; pages, clicks, errors and screenshots are gathered for you. At the end: a report, bugs from your bug notes, and AI-drafted test cases."),
      h("label", { class: "field" }, "Charter", charter),
      h("div", { class: "row" }, h("label", { class: "field" }, "Timebox", timebox), h("div", { class: "grow" }, projectBox)),
      h("label", { class: "choice small" }, shots, `📸 Screenshots on page changes, errors and bug notes (${BROWSER} asks to allow capturing pages)`),
      startButton,
      status
    );
  }

  // ── Flow ──────────────────────────────────────────────────────────────────

  let flowList: HTMLElement | null = null;
  let flowCount: HTMLElement | null = null;

  function paintFlow(full = true): void {
    if (flow && !full && flowList && flowCount) return updateFlow();
    flowList = flowCount = null;
    if (!flow) return paintFlowStart();
    const status = h("div");
    const check = h("input", { type: "text", maxlength: 200, placeholder: "Text the page should show now" });
    const addCheck = async () => {
      if (!check.value.trim()) return;
      const r = await send({ type: "flow:check", kind: "expectText", value: check.value });
      clear(status);
      if (!r.ok) status.append(h("div", { class: "notice bad" }, r.error ?? "Couldn't add it."));
      else check.value = "";
    };
    check.addEventListener("keydown", (e) => e.key === "Enter" && void addCheck());
    flowList = h("ol", { class: "small", style: "margin:0;padding-left:20px;max-height:180px;overflow:auto" });
    flowCount = h("strong", {});
    clear(
      flowBox,
      h("div", { class: "row between" }, h("strong", {}, "⏺️ Recording a flow"), flowCount),
      h("p", { class: "muted small", style: "margin:0" }, "Do the steps on the page. ", h("span", { class: "kbd" }, "Shift"), "+", h("span", { class: "kbd" }, "Alt"), "+click text to check it's shown. Passwords are never recorded."),
      flowList,
      h("div", { class: "row" }, check, h("button", { onclick: () => void addCheck() }, "+ Check")),
      status,
      h(
        "div",
        { class: "row" },
        h(
          "button",
          {
            class: "grow ok",
            onclick: async () => {
              const r = await send({ type: "flow:stop" });
              if (!r.ok) status.append(h("div", { class: "notice bad" }, r.error));
            },
          },
          "■ Stop and turn into a test"
        ),
        h("button", { class: "link small", onclick: () => confirmInline(flowBox, "Throw this recording away?", "Throw away", () => void send({ type: "flow:discard" })) }, "Discard")
      )
    );
    updateFlow();
  }

  function updateFlow(): void {
    if (!flow || !flowList || !flowCount) return;
    flowCount.textContent = flow.actions.length >= MAX_FLOW_ACTIONS ? `${MAX_FLOW_ACTIONS} steps: the limit` : plural(flow.actions.length, "step");
    clear(flowList, flow.actions.map((a) => h("li", { class: "ellipsis", title: a.text, style: a.kind.startsWith("expect") ? "color:var(--ok)" : "" }, a.text)));
    flowList.scrollTop = flowList.scrollHeight;
  }

  function paintFlowStart(): void {
    const status = h("div");
    const start = async (button: HTMLButtonElement) => {
      clear(status);
      const tab = await activeTab();
      const reply = await send({ type: "flow:start", tabId: tab?.id });
      if (reply.ok) return;
      if (!reply.needsSite) return void status.append(h("div", { class: "notice bad" }, reply.error));
      const pattern = reply.needsSite;
      const host = pattern.replace(/^\w+:\/\/|\/\*$/g, "");
      status.append(
        h(
          "div",
          { class: "notice info stack" },
          `Flows are recorded on sites with recording turned on. Turn it on for ${host}? ${BROWSER} will ask to allow it.`,
          h(
            "button",
            {
              class: "primary small",
              onclick: async () => {
                const granted = await chrome.permissions.request({ origins: [pattern] }).catch(() => false);
                if (!granted) return void status.append(h("div", { class: "notice warn" }, `${BROWSER}'s permission wasn't given.`));
                const on = await send({ type: "site:enable", pattern, tabId: tab?.id });
                if (!on.ok) return void status.append(h("div", { class: "notice bad" }, on.error ?? "Couldn't turn recording on."));
                await start(button);
              },
            },
            `Turn on for ${host} and record`
          )
        )
      );
    };
    const button: HTMLButtonElement = h("button", { class: "primary block", onclick: () => void start(button) }, "⏺️ Record a flow on this page");
    clear(
      flowBox,
      h("strong", {}, "⏺️ Record a flow as a test case"),
      h("p", { class: "muted small", style: "margin:0" }, "Click through a flow once. You get numbered steps with checks to save as a test case (AI can write it up), and the same flow as Cypress and Playwright code."),
      button,
      status
    );
  }

  // ── Accessibility ─────────────────────────────────────────────────────────

  function paintA11y(): void {
    const status = h("div");
    const button = h("button", { class: "block" }, "♿ Check this page's accessibility");
    button.addEventListener("click", async () => {
      clear(status);
      button.disabled = true;
      button.textContent = "Checking…";
      const tab = await activeTab();
      const r = await send({ type: "a11y:scan", tabId: tab?.id });
      button.disabled = false;
      button.textContent = "♿ Check this page's accessibility";
      if (!r.ok) status.append(h("div", { class: r.needsPermission ? "notice warn" : "notice bad" }, r.error, r.needsPermission ? " (Or turn recording on for this site: then the side panel can check it too.)" : ""));
    });
    clear(
      a11yBox,
      h("strong", {}, "♿ Accessibility check"),
      h("p", { class: "muted small", style: "margin:0" }, "WCAG 2.2 A/AA and best practices with axe-core: failing elements outlined on a screenshot, and one click to file them as bugs."),
      button,
      status
    );
  }

  // ── Recent ────────────────────────────────────────────────────────────────

  async function paintRecent(): Promise<void> {
    const [sessions, flows, scans] = await Promise.all([
      listItems<ExploreSession>("sessions").catch(() => []),
      listItems<Flow>("flows").catch(() => []),
      listItems<A11yScan>("scans").catch(() => []),
    ]);
    const items = [
      ...sessions.map((s) => ({ at: s.createdAt, icon: "🧭", text: s.charter, detail: `${plural(s.events.filter((e) => e.kind === "bug").length, "bug")} · ${plural(s.events.filter((e) => ["note", "question", "idea"].includes(e.kind)).length, "note")}`, url: `session.html#${s.id}` })),
      ...flows.map((f) => ({ at: f.createdAt, icon: "⏺️", text: f.title || f.startUrl, detail: plural(f.actions.length, "step"), url: `flow.html#${f.id}` })),
      ...scans.map((s) => ({ at: s.createdAt, icon: "♿", text: s.title || s.url, detail: s.violations.length ? plural(s.violations.length, "issue") : "no issues", url: `a11y.html#${s.id}` })),
    ]
      .sort((a, b) => b.at - a.at)
      .slice(0, 8);
    clear(
      recentBox,
      items.length ? h("strong", { class: "small muted" }, "Recent (kept on this computer)") : null,
      items.map((it) =>
        h(
          "a",
          { class: "card soft row", style: "gap:8px;padding:8px 10px;text-decoration:none;color:inherit", onclick: () => openTab(chrome.runtime.getURL(it.url)) },
          h("span", {}, it.icon),
          h("span", { class: "grow ellipsis small", title: it.text }, it.text),
          h("span", { class: "muted small", style: "white-space:nowrap" }, `${it.detail} · ${timeAgo(new Date(it.at).toISOString())}`)
        )
      )
    );
  }

  void load().then(() => {
    paintSession();
    paintFlow();
    paintA11y();
    void paintRecent();
  });
}
