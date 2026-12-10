// src/inspect/inspect.ts
// The developer inspector: a window that sits beside the app and shows, as it
// happens, what the tab's requests sent and got back, its console errors and
// what was clicked. Bodies can be taken away as formatted JSON or a TypeScript
// type, a request as cURL, fetch or a mock, everything as a HAR file, and the
// AI can explain a failure or a console error (similar errors show once, with
// a count). Prompt Studio copies a ready prompt for a coding agent (fix this
// error, investigate this request, a regression test…) or opens it in VS Code.
// It only reads what
// recording already keeps in the browser (background/logs.ts), already
// redacted; nothing is sent anywhere unless "Explain" is pressed.
//
// The parsing and copy-as code is shared with the web app's inspector.
import {
  asCurl,
  asFetch,
  asHar,
  asMock,
  asTypeScript,
  bodyShape,
  errorExplainContext,
  errorsAfter,
  explainContext,
  fromPageLog,
  groupConsole,
  headline,
  isFailed,
  likelyCause,
  operationName,
  SLOW_MS,
  splitUrl,
  startOf,
  type BrowserLog,
  type ConsoleGroup,
  type LogRequest,
} from "../../../client/src/lib/browserLog";
import {
  buildAgentPrompt,
  consoleEvidence,
  errorAgentPrompt,
  kindsForRequest,
  PROMPT_KINDS,
  requestEvidence,
  type PromptKind,
} from "../../../client/src/lib/agentPrompt";
import { VSCODE_MESSAGES, openPromptInVsCode } from "../shared/agentPromptLink";
import { clickTraceRow, framesBox, promptFrames, traceOf } from "./trace";
import { errorText, getClient, type Client } from "../shared/api";
import { $, clear, h } from "../shared/dom";
import { send } from "../shared/messages";
import { openSettings } from "../shared/openSettings";
import { getSettings } from "../shared/settings";
import { setSiteProject, sitePick } from "../shared/siteProject";
import type { FailureExplanation, PageLog, Project } from "../shared/types";

type View = "network" | "console" | "timeline";
type Filter = "all" | "failed" | "slow" | "bodies";
type Part = "sent" | "answer" | "errors";

const tabId = Number(new URLSearchParams(location.search).get("tab"));
const storageKey = `log:${tabId}`;

const state = {
  log: fromPageLog({}) as BrowserLog,
  view: "network" as View,
  filter: "all" as Filter,
  query: "",
  selected: "", // keyOf the request being looked at
  part: "answer" as Part,
  paused: false,
  closed: false,
};
const explanations = new Map<string, FailureExplanation>();
// Console errors, by kind of error (ConsoleGroup.key): explained, being explained, failed.
const errorExplanations = new Map<string, FailureExplanation>();
const explaining = new Set<string>();
const explainFailed = new Map<string, string>();

const keyOf = (r: LogRequest) => `${r.t}|${r.method}|${r.url}`;
const selected = () => state.log.network.find((r) => keyOf(r) === state.selected);
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour12: false });
const took = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`);
const tone = (r: LogRequest) => (r.status === 0 || r.status >= 500 ? "bad" : r.status >= 400 ? "warn" : "ok");
const statusBadge = (r: LogRequest) => h("span", { class: `badge ${tone(r)} status` }, String(r.status || "—"));
const empty = (message: string) => h("div", { class: "empty muted" }, message);

function toast(message: string): void {
  const box = $("#toast");
  box.textContent = message;
  box.classList.add("show");
  setTimeout(() => box.classList.remove("show"), 1600);
}
function copy(value: string, what: string): void {
  navigator.clipboard.writeText(value).then(
    () => toast(`${what} copied`),
    () => toast("The browser blocked the clipboard")
  );
}
function download(value: string, name: string): void {
  const url = URL.createObjectURL(new Blob([value], { type: "application/json" }));
  h("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ── The log ──────────────────────────────────────────────────────────────────

function use(raw: PageLog | undefined): void {
  state.log = fromPageLog(raw ?? {}, { page: state.log.page, title: state.log.title });
  redraw();
}

// A redraw replaces the whole list, which closes an open drop-down (the "Prompt
// for…" menu, the project picker) a moment after it opens, since the page keeps
// adding to the log. While one is open the redraw waits, and runs when it's
// closed: once you've picked, or clicked away.
let stale = false;
function menuOpen(): boolean {
  const el = document.activeElement;
  return el instanceof HTMLSelectElement && Boolean(el.closest("#list, #detail"));
}
function redraw(): void {
  if (menuOpen()) {
    stale = true;
    return;
  }
  stale = false;
  render();
}
const redrawIfWaiting = () => {
  if (stale && !menuOpen()) redraw();
};
document.addEventListener("focusout", () => setTimeout(redrawIfWaiting, 0));
// After a pick the drop-down keeps the focus: let go of it so the redraw can run.
document.addEventListener("change", (e) => e.target instanceof HTMLSelectElement && e.target.blur(), true);

async function load(): Promise<void> {
  const stored = await chrome.storage.session.get(storageKey);
  use(stored[storageKey] as PageLog | undefined);
}

chrome.storage.session.onChanged.addListener((changes) => {
  // A closed tab's log is removed; keep showing what was there.
  if (changes[storageKey] && !state.paused && !state.closed) use(changes[storageKey].newValue as PageLog | undefined);
});

// ── The header: which page, and whether it's being recorded ──────────────────

async function showPage(): Promise<void> {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const banner = $("#banner");
  const live = $("#live");
  if (!tab) {
    state.closed = true;
    live.className = "badge";
    live.textContent = "Tab closed";
    clear(banner, h("div", { class: "notice warn" }, "That tab is closed. What was recorded is still shown."));
    return;
  }
  const status = await send({ type: "site:status", tabId });
  state.log.page = tab.url?.split(/[?#]/)[0] ?? state.log.page;
  state.log.title = tab.title ?? state.log.title;
  $("#page").textContent = state.log.page || state.log.title || "This tab";
  live.className = `badge ${state.paused ? "warn" : status.enabled ? "ok" : "bad"}`;
  live.textContent = state.paused ? "❚❚ Paused" : status.enabled ? "● Live" : "Recording off";

  if (!status.pattern) {
    clear(banner, h("div", { class: "notice warn" }, "This page can't be recorded (a browser page or a file)."));
    return;
  }
  if (status.enabled) {
    const { responseBodies } = await getSettings();
    if (responseBodies === "all") return clear(banner);
    clear(
      banner,
      h(
        "div",
        { class: "notice info" },
        responseBodies === "off" ? "Request and response copies are switched off, so bodies won't show. " : "Copies are kept for failed requests only. ",
        h("a", { onclick: () => void openSettings() }, "Change it in Settings")
      )
    );
    return;
  }
  const pattern = status.pattern;
  const host = tab.url ? new URL(tab.url).host : "this site";
  const turnOn = h("button", { class: "primary small" }, `Record ${host}`);
  turnOn.addEventListener("click", async () => {
    // permissions.request has to run straight from the click.
    if (!(await chrome.permissions.request({ origins: [pattern] }))) return;
    const reply = await send({ type: "site:enable", pattern, tabId });
    if (!reply.ok) return toast(reply.error ?? "Couldn't turn recording on");
    await chrome.tabs.reload(tabId).catch(() => undefined);
    void showPage();
  });
  clear(
    banner,
    h("div", { class: "notice info row" }, h("span", { class: "grow" }, "Turn recording on to see requests here. The page reloads so you catch them from the start."), turnOn)
  );
}

chrome.tabs.onUpdated.addListener((id, change) => {
  if (id === tabId && (change.url || change.status === "complete")) void showPage();
});
chrome.tabs.onRemoved.addListener((id) => {
  if (id === tabId) void showPage();
});

// ── Toolbar ──────────────────────────────────────────────────────────────────

const VIEWS: View[] = ["network", "console", "timeline"];
const FILTERS: [Filter, string][] = [
  ["all", "All"],
  ["failed", "Failed"],
  ["slow", "Slow"],
  ["bodies", "With bodies"],
];

function toolbar(): void {
  const { network, console: messages } = state.log;
  const failed = network.filter(isFailed).length;
  const errors = messages.filter((c) => c.level !== "warn").length;
  const labels: Record<View, [string, number]> = {
    network: [`Network ${failed ? `${failed}/` : ""}${network.length}`, failed],
    console: [`Console ${messages.length}`, errors],
    timeline: ["Timeline", 0],
  };
  clear(
    $("#views"),
    VIEWS.map((view) =>
      h(
        "button",
        {
          class: `${state.view === view ? "on" : ""}${labels[view][1] ? " has-bad" : ""}`,
          "data-view": view,
          onclick: () => {
            state.view = view;
            render();
          },
        },
        labels[view][0]
      )
    )
  );
  $("#filters").classList.toggle("hidden", state.view !== "network");
  clear(
    $("#chips"),
    FILTERS.map(([filter, label]) =>
      h(
        "button",
        {
          class: `chip small${state.filter === filter ? " on" : ""}`,
          onclick: () => {
            state.filter = filter;
            render();
          },
        },
        label
      )
    )
  );
}

$("#search").addEventListener("input", (e) => {
  state.query = (e.target as HTMLInputElement).value.toLowerCase();
  render();
});
$("#pause").addEventListener("click", () => {
  state.paused = !state.paused;
  $("#pause").textContent = state.paused ? "▶ Resume" : "❚❚ Pause";
  if (!state.paused) void load();
  void showPage();
});
$("#clear").addEventListener("click", async () => {
  await send({ type: "log:clear", tabId });
  state.selected = "";
  explanations.clear();
  errorExplanations.clear();
  explainFailed.clear();
  use(undefined);
});
$("#har").addEventListener("click", () => {
  if (!state.log.network.length) return toast("No requests yet");
  download(asHar(state.log), `requests-${new Date().toISOString().slice(0, 19).replace(/:/g, "-")}.har`);
});

// ── Views ────────────────────────────────────────────────────────────────────

const matches = (r: LogRequest) =>
  (!state.query || [r.method, r.url, String(r.status), r.request, r.response, r.error].some((s) => s?.toLowerCase().includes(state.query))) &&
  (state.filter === "all" || (state.filter === "failed" ? isFailed(r) : state.filter === "slow" ? r.ms >= SLOW_MS : Boolean(r.request || r.response)));

const firstPart = (r: LogRequest): Part => (r.response && (isFailed(r) || !r.request) ? "answer" : r.request ? "sent" : "answer");

function select(r: LogRequest): void {
  state.selected = keyOf(r);
  state.part = firstPart(r);
  for (const row of document.querySelectorAll<HTMLElement>(".req")) row.classList.toggle("on", row.dataset.key === state.selected);
  detail();
}

// From the console or the timeline to the request itself.
function show(r: LogRequest): void {
  state.view = "network";
  state.filter = "all";
  state.selected = keyOf(r);
  state.part = firstPart(r);
  render();
  document.querySelector(".req.on")?.scrollIntoView({ block: "center" });
}

function networkList(): void {
  const list = $("#list");
  // Follow new requests like DevTools does, unless you've scrolled up.
  const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  const rows = state.log.network.filter(matches);
  const from = rows.length ? Math.min(...rows.map(startOf)) : 0;
  const width = rows.length ? Math.max(1, Math.max(...rows.map((r) => r.t)) - from) : 1;
  clear(
    list,
    rows.length
      ? rows.map((r) => {
          const left = Math.min(98.5, ((startOf(r) - from) / width) * 100);
          const bar = h("i", { class: isFailed(r) ? "bad" : r.ms >= SLOW_MS ? "warn" : "" });
          bar.style.left = `${left}%`;
          bar.style.width = `${Math.min(100 - left, Math.max(1.5, (r.ms / width) * 100))}%`;
          const op = operationName(r);
          const key = keyOf(r);
          return h(
            "button",
            { class: `req${isFailed(r) ? " failed" : ""}${key === state.selected ? " on" : ""}`, title: r.url, "data-key": key, onclick: () => select(r) },
            statusBadge(r),
            h("span", { class: "method" }, r.method),
            h("span", { class: "where" }, h("span", { class: "path ellipsis" }, splitUrl(r.url).path, op ? h("em", {}, ` ${op}`) : null), h("span", { class: "track" }, bar)),
            h("span", { class: `ms${r.ms >= SLOW_MS ? " slow" : ""}` }, took(r.ms))
          );
        })
      : empty(state.log.network.length ? "Nothing matches." : "No requests yet. Use the app: they appear here as they happen.")
  );
  if (atEnd) list.scrollTop = list.scrollHeight;
}

// Similar messages (same text once ids and numbers are taken out, same top
// stack frame) show once, with how many times they came up.
function consoleList(): void {
  const groups = groupConsole(state.log.console);
  clear(
    $("#list"),
    groups.length
      ? [
          client && projects.length > 1 ? h("div", { class: "row wrap muted small console-ai" }, "Explain errors in", projectPicker()) : null,
          ...groups.map((g) => {
            const c = g.first;
            const warn = c.level === "warn";
            const cause = warn ? undefined : likelyCause(state.log, c);
            const trace = traceOf(c.message, state.log.page, redrawConsole);
            // The group with its frames as the original file:line where the source maps tell.
            const mapped = { ...g, frames: promptFrames(trace, g.frames) };
            return h(
              "div",
              { class: `msg ${warn ? "warn" : "bad"}`, "data-key": g.key },
              h(
                "div",
                { class: "row between muted small" },
                h(
                  "span",
                  {},
                  `${clock(c.t)}${g.count > 1 ? ` – ${clock(g.last.t)}` : ""} · ${c.level} `,
                  g.count > 1 ? h("span", { class: `badge ${warn ? "warn" : "bad"} count`, title: `Happened ${g.count} times` }, `×${g.count}`) : null
                ),
                h("button", { class: "link small", onclick: () => copy(c.message, "Message") }, "Copy")
              ),
              h("pre", {}, trace ? withoutFrames(c.message) : c.message),
              framesBox(trace, repositories()),
              cause ? h("button", { class: "small cause", onclick: () => show(cause) }, "Probably from ", statusBadge(cause), `${cause.method} ${splitUrl(cause.url).path}`) : null,
              h(
                "div",
                { class: "row wrap" },
                agentPromptRow(["console_error", "regression_test", "broken_interaction"], (kind) =>
                  buildAgentPrompt({ kind, evidence: { ...consoleEvidence(state.log, mapped), browser: navigator.userAgent, analysis: errorExplanations.get(g.key) ?? null } })
                ),
                explainErrorBox(mapped)
              )
            );
          }),
        ]
      : empty("No console errors or warnings.")
  );
}

// The message without its stack lines, which the frames box shows (mapped and clickable).
const withoutFrames = (message: string) =>
  message
    .split("\n")
    .filter((line) => !/^\s*at\s+\S/.test(line) && !/^\s*[^\s@]*@\S+:\d+(?::\d+)?\s*$/.test(line))
    .join("\n");

// The project's repositories, so VS Code opens the file in the matching folder.
const repositories = () => projects.find((p) => p.id === projectId)?.repositories ?? [];

// Source maps resolve in the background: redraw the console once, not per frame.
let redrawQueued = false;
function redrawConsole(): void {
  if (redrawQueued) return;
  redrawQueued = true;
  setTimeout(() => {
    redrawQueued = false;
    if (state.view === "console") redraw();
  }, 50);
}

// A click's element position mapped through the source maps: redraw the timeline.
function redrawTimeline(): void {
  if (state.view === "timeline") redraw();
}

function timeline(): void {
  const moments = [
    ...state.log.steps.map((s) => ({
      t: s.t,
      node: h(
        "div",
        { class: "moment" },
        h("span", { class: "muted" }, clock(s.t)),
        // A click: what handled it, in which component, where it's written, and the requests it started.
        h("div", {}, h("strong", {}, s.text), clickTraceRow(s, state.log, repositories(), redrawTimeline, show))
      ),
    })),
    ...state.log.console.map((c) => ({
      t: c.t,
      node: h("div", { class: `moment ${c.level === "warn" ? "warn" : "bad"}` }, h("span", { class: "muted" }, clock(c.t)), h("span", {}, c.message.split("\n")[0] ?? "")),
    })),
    ...state.log.network.map((r) => ({
      t: startOf(r),
      node: h(
        "button",
        { class: `moment${isFailed(r) ? " bad" : ""}`, onclick: () => show(r) },
        h("span", { class: "muted" }, clock(startOf(r))),
        h("span", {}, statusBadge(r), ` ${r.method} ${splitUrl(r.url).path} · ${took(r.ms)}`)
      ),
    })),
  ].sort((a, b) => a.t - b.t);
  clear($("#list"), moments.length ? moments.map((m) => m.node) : empty("Nothing recorded yet."));
}

// ── One request ──────────────────────────────────────────────────────────────

let shown = ""; // what the detail pane shows, so live updates don't redraw it

function detail(): void {
  const pane = $("#detail");
  const r = selected();
  const errors = r ? errorsAfter(state.log, r) : [];
  const now = r ? `${state.selected}|${state.part}|${errors.length}|${explanations.has(state.selected)}` : "none";
  if (now === shown) return;
  shown = now;
  if (!r) return clear(pane, empty("Pick a request to see what it sent and got back."));

  const { origin, path, hadQuery } = splitUrl(r.url);
  const copyAs = h(
    "select",
    { class: "small copy-as", title: "Take this request into your own tools" },
    h("option", { value: "" }, "Copy as…"),
    h("option", { value: "curl" }, "cURL (send it again)"),
    h("option", { value: "fetch" }, "fetch (send it again)"),
    h("option", { value: "cypress" }, "Cypress mock of the answer"),
    h("option", { value: "playwright" }, "Playwright mock of the answer"),
    h("option", { value: "msw" }, "MSW mock of the answer"),
    h("option", { value: "url" }, "Address")
  );
  copyAs.addEventListener("change", () => {
    const kind = copyAs.value;
    copyAs.value = "";
    if (kind === "curl") copy(asCurl(r), "cURL command");
    else if (kind === "fetch") copy(asFetch(r), "fetch call");
    else if (kind === "url") copy(r.url.replace(/\?.*$/, ""), "Address");
    else if (kind === "cypress" || kind === "playwright" || kind === "msw") copy(asMock(r, kind), "Mock");
  });

  const part = (value: Part, label: string) =>
    h(
      "button",
      {
        class: state.part === value ? "on" : "",
        "data-part": value,
        onclick: () => {
          state.part = value;
          detail();
        },
      },
      label
    );

  clear(
    pane,
    h("div", { class: "row wrap" }, h("strong", {}, r.method), statusBadge(r), h("span", { class: "muted small" }, `${took(r.ms)} · answered ${clock(r.t)}`), h("span", { class: "grow" }), copyAs),
    h("div", { class: "address" }, h("span", { class: "muted" }, origin), path, hadQuery ? h("span", { class: "muted", title: "The query string isn't recorded" }, "?…") : null),
    r.error ? h("div", { class: "notice bad" }, r.error) : null,
    agentPromptRow(kindsForRequest(r), (kind) =>
      buildAgentPrompt({ kind, evidence: { ...requestEvidence(state.log, r), browser: navigator.userAgent, analysis: explanations.get(keyOf(r)) ?? null } })
    ),
    explainBox(r),
    h("div", { class: "tabs" }, part("sent", r.request ? "Sent" : "Sent (none)"), part("answer", r.response ? "Answer" : "Answer (none)"), part("errors", `Errors after${errors.length ? ` (${errors.length})` : ""}`)),
    state.part === "sent"
      ? bodyView(r.request, r.requestCut, "RequestBody", "request.json", "No copy of what was sent. A GET sends nothing, and bodies sent to sign-in addresses are never kept.")
      : state.part === "answer"
        ? bodyView(r.response, r.responseCut, "ResponseBody", "response.json", r.status === 0 ? "No answer came back." : "No copy of the answer. Only text and JSON answers are kept, and never successful sign-in answers.")
        : errors.length
          ? h("div", {}, errors.map((e) => h("div", { class: "msg bad" }, h("div", { class: "muted small" }, `+${Math.max(0, e.t - r.t)} ms · ${e.level}`), h("pre", {}, e.message))))
          : empty("No console errors in the 3 seconds after this answer.")
  );
}

// Values the extension hid stand out, so nobody mistakes them for real ones.
const marked = (value: string) => value.split(/(\[hidden[^\]]*\])/g).map((piece) => (piece.startsWith("[hidden") ? h("span", { class: "hid" }, piece) : piece));

function tree(value: unknown, name: string | null, depth: number): HTMLElement {
  const label = name === null ? null : h("span", { class: "k" }, `${name}: `);
  if (value === null || typeof value !== "object") {
    const kind = value === null ? "nil" : typeof value;
    return h("div", { class: "node" }, label, h("span", { class: kind }, typeof value === "string" ? ['"', marked(value), '"'] : String(value)));
  }
  const list = Array.isArray(value);
  const entries = Object.entries(value as Record<string, unknown>);
  const [openMark, closeMark] = list ? ["[", "]"] : ["{", "}"];
  if (!entries.length) return h("div", { class: "node" }, label, openMark + closeMark);
  return h(
    "details",
    { class: "node", open: depth < 3 && entries.length <= 50 },
    h("summary", {}, label, openMark, h("span", { class: "muted count" }, ` ${entries.length} ${list ? "items" : "keys"} ${closeMark}`)),
    entries.map(([k, v]) => tree(v, list ? null : k, depth + 1)),
    h("div", {}, closeMark)
  );
}

function bodyView(body: string | undefined, cut: boolean | undefined, typeName: string, fileName: string, none: string): HTMLElement {
  if (!body) return empty(none);
  const shape = bodyShape(body);
  const json = shape.kind === "json" ? shape.value : shape.kind === "form" ? Object.fromEntries(shape.fields) : undefined;
  const pretty = json !== undefined ? JSON.stringify(json, null, 2) : shape.kind === "loose-json" ? shape.text : body;
  const button = (label: string, action: () => void, primary = false) => h("button", { class: `small${primary ? " primary" : ""}`, onclick: action }, label);
  return h(
    "div",
    { class: "stack" },
    h(
      "div",
      { class: "row wrap" },
      cut ? h("span", { class: "badge warn", title: "This body was longer than the extension keeps (or it's one of the oldest in a busy log), so only its start was kept. It's closed off at the last whole value so it parses." }, "cut short") : null,
      h("span", { class: "grow" }),
      json !== undefined
        ? [
            button("Copy JSON", () => copy(pretty, "Formatted JSON"), true),
            button("One line", () => copy(JSON.stringify(json), "JSON on one line")),
            button("TS type", () => copy(asTypeScript(json, typeName), "TypeScript type")),
            button("Download", () => download(`${pretty}\n`, fileName)),
          ]
        : button("Copy", () => copy(pretty, "Body"), true)
    ),
    h("div", { class: "body" }, json !== undefined ? tree(json, null, 0) : h("pre", {}, marked(pretty)))
  );
}

// ── Agent prompts (Prompt Studio) ────────────────────────────────────────────

// "Copy agent prompt" for the kind that fits best, and a menu with the others
// and "Open in VS Code" (the ServiceDesk4u VS Code extension takes it to the
// editor's chat). Built on click, so an AI explanation given since is included.
function agentPromptRow(kinds: PromptKind[], build: (kind: PromptKind) => string): HTMLElement {
  const first = kinds[0] ?? "failed_request";
  const main = h("button", { class: "small agent-prompt", title: `${PROMPT_KINDS[first].label}: a ready prompt with the evidence, expected and actual behaviour and testing requirements, for Claude Code, Cursor, Copilot…` }, "🤖 Copy agent prompt");
  main.addEventListener("click", () => copy(build(first), "Agent prompt"));
  const more = h(
    "select",
    { class: "small prompt-for", title: "Other prompts for your coding agent" },
    h("option", { value: "" }, "Prompt for…"),
    kinds.map((k) => h("option", { value: k }, `${PROMPT_KINDS[k].icon} ${PROMPT_KINDS[k].label}`)),
    h("option", { value: "vscode" }, `Open in VS Code: ${PROMPT_KINDS[first].label.toLowerCase()}`)
  );
  more.addEventListener("change", () => {
    const pick = more.value;
    more.value = "";
    if (pick === "vscode") void openPromptInVsCode(build(first), first).then((done) => toast(VSCODE_MESSAGES[done]));
    else if (pick) copy(build(pick as PromptKind), "Agent prompt");
  });
  return h("div", { class: "row wrap agent-prompts" }, main, more);
}

// ── Explain this failure ─────────────────────────────────────────────────────

let client: Client | null = null;
let projects: Project[] = [];
let projectId = "";

const tabUrl = async () => (await chrome.tabs.get(tabId).catch(() => null))?.url;

async function loadProjects(): Promise<void> {
  client = await getClient();
  if (client) {
    projects = await client.listProjects().catch(() => []);
    const pick = await sitePick(await tabUrl());
    projectId = pick && projects.some((p) => p.id === pick.projectId) ? pick.projectId : (projects[0]?.id ?? "");
  }
  shown = "";
  render();
}

function projectPicker(): HTMLSelectElement {
  const picker = h("select", { class: "small project", title: "The project the AI request is made in" }, projects.map((p) => h("option", { value: p.id }, p.name)));
  picker.value = projectId;
  picker.addEventListener("change", async () => {
    projectId = picker.value;
    await setSiteProject(await tabUrl(), projectId);
  });
  return picker;
}

function explainBox(r: LogRequest): HTMLElement {
  const answer = explanations.get(keyOf(r));
  if (answer) return explanationCard(answer, requestHeading(r), false, [], () => {
    explanations.delete(keyOf(r));
    detail();
  });
  if (!client) return h("div", { class: "muted small" }, "Sign in from the extension's icon to have AI explain failures.");
  if (!projects.length) return h("div");
  const picker = projectPicker();
  const status = h("div");
  const go = h("button", { class: `small explain${isFailed(r) ? " primary" : ""}` }, isFailed(r) ? "✨ Explain this failure" : "✨ Ask AI about this request");
  go.addEventListener("click", () => void explain(r, go, status));
  return h(
    "div",
    { class: "ai-card" },
    h("div", { class: "row wrap" }, go, picker),
    h("div", { class: "muted small" }, "Sends this request, the answer and what happened around it to your organisation's AI."),
    status
  );
}

async function explain(r: LogRequest, button: HTMLButtonElement, status: HTMLElement): Promise<void> {
  if (!client) return;
  const label = button.textContent;
  button.disabled = true;
  button.textContent = "Reading the log…";
  clear(status);
  try {
    const answer = await client.explainFailure({
      projectId,
      request: {
        method: r.method,
        url: r.url,
        status: r.status,
        ms: Math.round(r.ms),
        ...(r.error ? { error: r.error.slice(0, 300) } : {}),
        ...(r.request ? { sent: r.request.slice(0, 4000), sentCut: r.requestCut } : {}),
        ...(r.response ? { answer: r.response.slice(0, 4000), answerCut: r.responseCut } : {}),
      },
      ...explainContext(state.log, r),
      ...(state.log.page ? { page: state.log.page.slice(0, 500) } : {}),
    });
    explanations.set(keyOf(r), answer);
    detail();
  } catch (e) {
    button.disabled = false;
    button.textContent = label;
    clear(status, h("div", { class: "notice bad" }, errorText(e)));
  }
}

// ── Explain a console error (the AI error detective) ─────────────────────────

function explainErrorBox(g: ConsoleGroup): HTMLElement | null {
  const answer = errorExplanations.get(g.key);
  if (answer) {
    const prompt = h("button", { class: "small primary", title: "A bug-fix prompt with the error, its stack, what happened before it and this explanation, for Claude Code, Cursor, Copilot…" }, "🤖 Agent prompt");
    prompt.addEventListener("click", () => copy(errorAgentPrompt(state.log, g, answer), "Agent prompt"));
    const what = `${headline(g.first.message).slice(0, 120)}${g.count > 1 ? ` (×${g.count})` : ""}`;
    return explanationCard(answer, `\`${what}\``, true, [prompt], () => {
      errorExplanations.delete(g.key);
      consoleList();
    });
  }
  if (!client) return h("div", { class: "muted small" }, "Sign in from the extension's icon to have AI explain this error.");
  if (!projects.length) return null;
  const pending = explaining.has(g.key);
  const go = h("button", { class: "small explain", disabled: pending, title: "The problem, the likely cause, where to investigate and a fix, from this error, its stack and what happened just before" }, pending ? "Reading the error…" : "✨ Explain");
  go.addEventListener("click", () => void explainError(g));
  const failed = explainFailed.get(g.key);
  return h("div", { class: "row wrap" }, go, failed ? h("div", { class: "notice bad small" }, failed) : null);
}

async function explainError(g: ConsoleGroup): Promise<void> {
  if (!client || explaining.has(g.key)) return;
  explaining.add(g.key);
  explainFailed.delete(g.key);
  consoleList();
  try {
    const answer = await client.explainError({
      projectId,
      ...errorExplainContext(state.log, g),
      ...(state.log.page ? { page: state.log.page.slice(0, 500) } : {}),
      browser: navigator.userAgent.slice(0, 255),
    });
    errorExplanations.set(g.key, answer);
  } catch (e) {
    explainFailed.set(g.key, errorText(e));
  } finally {
    explaining.delete(g.key);
    if (state.view === "console") consoleList();
  }
}

// ── The answer ───────────────────────────────────────────────────────────────

const SIDE = { frontend: "Fix in the page's code", backend: "Fix on the server", both: "Fix on both sides", network: "Network or setup", unclear: "Side unclear" };

const requestHeading = (r: LogRequest) => `\`${r.method} ${splitUrl(r.url).path}\` → ${r.status || "no answer"}`;

/** An explanation: of a failed request, or of a console error (problem: the summary is "the problem"). */
function explanationCard(e: FailureExplanation, heading: string, problem: boolean, actions: HTMLElement[], close: () => void): HTMLElement {
  const sections: [string, string | string[]][] = [
    ...(problem ? ([["Problem", e.summary]] as [string, string][]) : []),
    ["Likely cause", e.likelyCause],
    ["Evidence from the log", e.evidence],
    [problem ? "Where to investigate" : "Where to look", e.whereToLook],
    ["Suggested fix", e.suggestedFix],
    ["How to confirm", e.howToConfirm],
    ["Test to add", e.regressionTest],
  ];
  const filled = sections.filter(([, value]) => value.length);
  const markdown = [
    `### AI explanation: ${heading}`,
    problem ? "" : e.summary,
    `${SIDE[e.side]} · ${e.confidence} confidence`,
    ...filled.map(([title, value]) => `**${title}**\n${Array.isArray(value) ? value.map((v) => `- ${v}`).join("\n") : value}`),
  ]
    .filter(Boolean)
    .join("\n\n");
  return h(
    "div",
    { class: "ai-card explanation" },
    h(
      "div",
      { class: "row wrap" },
      h("strong", {}, "✨ AI explanation"),
      h("span", { class: "badge brand" }, SIDE[e.side]),
      h("span", { class: `badge ${e.confidence === "high" ? "ok" : e.confidence === "medium" ? "warn" : ""}` }, `${e.confidence} confidence`),
      h("span", { class: "grow" }),
      actions,
      h("button", { class: "small", onclick: () => copy(markdown, "Explanation") }, "Copy"),
      h("button", { class: "small", onclick: close }, "Close")
    ),
    problem ? null : h("div", {}, h("strong", {}, e.summary)),
    filled.map(([title, value]) => h("div", {}, h("div", { class: "heading" }, title), Array.isArray(value) ? h("ul", {}, value.map((v) => h("li", {}, v))) : h("div", { class: "prose" }, value))),
    h("div", { class: "muted small" }, `Written by ${e.model} from the log only; it hasn't seen your code.`)
  );
}

// ── Render ───────────────────────────────────────────────────────────────────

function render(): void {
  toolbar();
  // Open on the first failure: it's what you came to look at.
  if (!selected()) {
    const first = state.log.network.find(isFailed);
    state.selected = first ? keyOf(first) : "";
    if (first) state.part = firstPart(first);
  }
  if (state.view === "network") networkList();
  else if (state.view === "console") consoleList();
  else timeline();
  $("#detail").classList.toggle("hidden", state.view !== "network");
  $("main").classList.toggle("wide", state.view !== "network");
  detail();
}

void load();
void showPage();
void loadProjects();
