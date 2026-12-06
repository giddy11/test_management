// src/sidepanel/sidepanel.ts
// Chrome's side panel, next to the app being tested, in six tabs:
//   Guides  — follow a testing guide, tick steps Done or flag an Issue, and
//             report a bug from an issue with the step filled in (this file;
//             ticks go to PUT /test-guides/:id/checks/:checkId).
//   Runs    — work through a test run's cases (runs.ts).
//   Retest  — fixes to check for bugs you reported (retest.ts).
//   Tickets — customer tickets assigned to you (tickets.ts).
//   IT      — approvals and IT requests (it.ts), only where the service desk
//             is in use.
//   Explore — exploratory sessions, recording a flow as a test case, and the
//             accessibility check (explore.ts).
// Each tab has its own pane, kept while you switch, so a half-done run or
// reply isn't lost by peeking at another tab.
import { Client, errorText, getClient, onAuthChanged } from "../shared/api";
import { $, clear, h, openTab } from "../shared/dom";
import { send } from "../shared/messages";
import { endpoints } from "../shared/settings";
import { signInForm } from "../shared/signin";
import type { CheckRow, CheckStatus, GuideCheck, GuideContext, GuideDetail, GuideListItem, GuideSection, Project } from "../shared/types";
import { GUIDE_CHANGED_KEY, OPEN_GUIDE_KEY, SHOW_TAB_KEY, bugPath, guidePath, type OpenGuideRequest } from "../shared/work";

import { pageAware } from "../shared/pageAware";
import { siteProject } from "../shared/siteProject";
import { mountExplore } from "./explore";
import { mountGuest } from "./guest";
import { guestMode, setGuestMode } from "../shared/guest";
import { mountIt } from "./it";
import { mountRetest } from "./retest";
import { mountRuns } from "./runs";
import { mountTickets } from "./tickets";
import { PROJECT_KEY, loading, problem } from "./ui";

type TabName = "guides" | "runs" | "retest" | "tickets" | "it" | "explore";
const TAB_KEY = "sidepanel:tab";
const TABS: { name: TabName; label: string; icon: string }[] = [
  { name: "guides", label: "Guides", icon: "📋" },
  { name: "runs", label: "Runs", icon: "🧪" },
  { name: "retest", label: "Retest", icon: "🔁" },
  { name: "tickets", label: "Tickets", icon: "🎫" },
  { name: "it", label: "IT", icon: "🖥️" },
  { name: "explore", label: "Explore", icon: "🧭" },
];

const root = $("#main");
const here = $("#here");
let hereTimer: ReturnType<typeof setTimeout> | undefined;
const nav = $("#tabs");
// The Guides pane. Everything below renders into it.
let main: HTMLElement = h("div", { class: "pane" });
let panes = new Map<TabName, HTMLElement>();
const mounted = new Set<TabName>();
const counters = new Map<TabName, HTMLElement>();
let currentTab: TabName = "guides";

let signedIn: boolean | null = null;
// The customer view (no account) stops following tabs when it's replaced.
let stopGuest: (() => void) | null = null;
let openGuideId: string | null = null;

void start();

async function start(): Promise<void> {
  const { environment, apiUrl } = await endpoints();
  $("#env").classList.toggle("hidden", environment !== "test");
  $("#env").title = apiUrl;

  // Listen before reading: the popup opens this panel and then asks for a
  // guide, and the ask can land while the panel is still starting up.
  let handledAt = 0;
  const handle = (request: OpenGuideRequest | undefined) => {
    if (!request || request.at <= handledAt) return false;
    if (Date.now() - request.at > 60_000) {
      void chrome.storage.session.remove(OPEN_GUIDE_KEY); // left over from earlier
      return false;
    }
    handledAt = request.at;
    void chrome.storage.session.remove(OPEN_GUIDE_KEY);
    void route(request);
    return true;
  };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "session") return;
    handle(changes[OPEN_GUIDE_KEY]?.newValue as OpenGuideRequest | undefined);
    const show = changes[SHOW_TAB_KEY]?.newValue as { tab: TabName; at: number } | undefined;
    if (show) void showTabRequest(show);
    const changed = changes[GUIDE_CHANGED_KEY]?.newValue as { guideId: string } | undefined;
    if (changed && changed.guideId === openGuideId) void showGuide(changed.guideId);
  });
  onAuthChanged(async () => {
    if (Boolean(await getClient()) !== signedIn) void route();
  });
  // The strip under the tabs follows the page you're on.
  chrome.tabs.onActivated.addListener(() => refreshHere());
  chrome.tabs.onUpdated.addListener((_id, change, tab) => {
    if (tab.active && (change.url || change.status === "complete")) refreshHere();
  });

  const pending = (await chrome.storage.session.get(OPEN_GUIDE_KEY))[OPEN_GUIDE_KEY] as OpenGuideRequest | undefined;
  if (!handle(pending) && !handledAt) await route();
  const show = (await chrome.storage.session.get(SHOW_TAB_KEY))[SHOW_TAB_KEY] as { tab: TabName; at: number } | undefined;
  if (show) await showTabRequest(show);
}

async function showTabRequest(show: { tab: TabName; at: number }): Promise<void> {
  void chrome.storage.session.remove(SHOW_TAB_KEY);
  if (Date.now() - show.at > 60_000 || !TABS.some((t) => t.name === show.tab)) return;
  const client = await getClient();
  if (client && panes.size) selectTab(client, show.tab);
  else await chrome.storage.local.set({ [TAB_KEY]: show.tab }); // used once signed in
}

async function route(request?: OpenGuideRequest): Promise<void> {
  const client = await getClient();
  signedIn = Boolean(client);
  stopGuest?.();
  stopGuest = null;
  if (!client) {
    openGuideId = null;
    nav.classList.add("hidden");
    clear(here);
    // A customer of one of the products (no account), or a team member who
    // chose to sign in here before.
    if ((await guestMode()) === "customer") {
      stopGuest = await mountGuest(root, () => void route(request));
      return;
    }
    clear(
      root,
      await signInForm(() => void route(request)),
      h("p", { class: "muted small" }, "Not on the team? ", h("a", { onclick: async () => (await setGuestMode("customer"), void route(request)) }, "Report without an account"))
    );
    return;
  }
  buildTabs(client);
  if (request) {
    selectTab(client, "guides");
    await chrome.storage.local.set({ [PROJECT_KEY]: request.projectId });
    await showGuide(request.guideId);
  } else {
    const remembered = (await chrome.storage.local.get(TAB_KEY))[TAB_KEY] as TabName | undefined;
    selectTab(client, remembered && TABS.some((t) => t.name === remembered) ? remembered : "guides");
  }
}

// ── Tabs ─────────────────────────────────────────────────────────────────────

function buildTabs(client: Client): void {
  panes = new Map(TABS.map((t) => [t.name, h("div", { class: "pane hidden" })]));
  main = panes.get("guides")!;
  mounted.clear();
  counters.clear();
  clear(root, [...panes.values()]);
  clear(
    nav,
    TABS.map((t) => {
      const count = h("span", { class: "count hidden" });
      counters.set(t.name, count);
      return h("button", { class: "tab", "data-tab": t.name, title: t.label, onclick: () => selectTab(client, t.name, true) }, h("span", { class: "icon" }, t.icon), h("span", {}, t.label), count);
    })
  );
  nav.classList.remove("hidden");
  void loadCounts(client);
  refreshHere();
}

// "📍 Project · N open bugs on this page" for the active tab of this window.
function refreshHere(): void {
  clearTimeout(hereTimer);
  hereTimer = setTimeout(async () => {
    const client = await getClient();
    if (!client) return clear(here);
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    clear(here, tab ? pageAware(client, tab, { maxBugs: 3 }) : null);
  }, 250);
}

function selectTab(client: Client, name: TabName, clicked = false): void {
  // Clicking the tab you're on reloads it (back to its list).
  if (clicked && name === currentTab && mounted.has(name)) mounted.delete(name);
  currentTab = name;
  void chrome.storage.local.set({ [TAB_KEY]: name });
  for (const [n, pane] of panes) pane.classList.toggle("hidden", n !== name);
  for (const b of nav.querySelectorAll<HTMLElement>(".tab")) b.classList.toggle("on", b.dataset.tab === name);
  if (mounted.has(name)) return;
  mounted.add(name);
  const pane = panes.get(name)!;
  const count = (n: number) => setCount(name, n);
  if (name === "guides") void showList(client);
  if (name === "runs") mountRuns(pane, client);
  if (name === "retest") mountRetest(pane, client, count);
  if (name === "tickets") mountTickets(pane, client, count);
  if (name === "it") mountIt(pane, client, count);
  if (name === "explore") mountExplore(pane, client);
}

function setCount(name: TabName, n: number): void {
  const el = counters.get(name);
  if (!el) return;
  el.textContent = n > 99 ? "99+" : String(n);
  el.classList.toggle("hidden", n <= 0);
}

// Numbers on the tabs before they're opened, and the IT tab only where the
// service desk is in use.
async function loadCounts(client: Client): Promise<void> {
  const it = nav.querySelector<HTMLElement>('[data-tab="it"]');
  const [summary, desk] = await Promise.allSettled([client.myWorkSummary(), client.serviceDeskCounts()]);
  if (summary.status === "fulfilled") {
    const of = (side: "assigned" | "reported", kind: string, state: "open" | "waiting") => summary.value[side].find((k) => k.kind === kind)?.[state] ?? 0;
    setCount("retest", of("reported", "bug", "waiting") + of("reported", "feature_request", "waiting"));
    setCount("tickets", of("assigned", "ticket", "open"));
  }
  if (desk.status === "fulfilled") setCount("it", desk.value.pendingApprovals);
  else if (it && currentTab !== "it") it.classList.add("hidden");
}

// ── The list of guides ───────────────────────────────────────────────────────

async function showList(client: Client): Promise<void> {
  openGuideId = null;
  clear(main, loading("Loading your projects…"));
  let projects: Project[];
  try {
    projects = await client.listProjects();
  } catch (e) {
    clear(main, problem(e, () => void showList(client)));
    return;
  }
  if (!projects.length) {
    clear(main, h("p", { class: "muted" }, "You're not in any project yet."));
    return;
  }
  // The project of the site you're on, else the one picked last.
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const onSite = await siteProject(tab?.url);
  const remembered = (await chrome.storage.local.get(PROJECT_KEY))[PROJECT_KEY] as string | undefined;
  const select = h("select", {}, projects.map((p) => h("option", { value: p.id }, p.name)));
  select.value = [onSite, remembered].find((id) => id && projects.some((p) => p.id === id)) ?? projects[0]!.id;
  const list = h("div", { class: "stack" });
  select.addEventListener("change", () => {
    void chrome.storage.local.set({ [PROJECT_KEY]: select.value });
    void fillList(client, select.value, list);
  });
  clear(main, h("label", { class: "field" }, "Project", select), list);
  await fillList(client, select.value, list);
}

async function fillList(client: Client, projectId: string, list: HTMLElement): Promise<void> {
  clear(list, loading("Loading guides…"));
  let guides: GuideListItem[];
  try {
    guides = await client.listGuides(projectId);
  } catch (e) {
    clear(list, problem(e, () => void fillList(client, projectId, list)));
    return;
  }
  if (!guides.length) {
    clear(list, h("p", { class: "muted" }, "No testing guides in this project yet. Developers write them with the ServiceDesk4u VS Code extension."));
    return;
  }
  // Mine first (I'm one of the testers), then published, then drafts.
  const rank = (g: GuideListItem) => (g.myProgress ? 0 : g.status === "published" ? 1 : 2);
  guides.sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title));
  clear(
    list,
    guides.map((g) =>
      h(
        "button",
        { class: "guide-row", onclick: () => void showGuide(g.id) },
        h("div", { class: "row between" }, h("strong", { class: "grow" }, g.title), g.status === "draft" ? h("span", { class: "badge" }, "Draft") : null),
        g.myProgress
          ? [progressBar(g.myProgress.done, g.myProgress.issues, g.myProgress.total), h("span", { class: "muted small" }, progressText(g.myProgress.done, g.myProgress.issues, g.myProgress.total))]
          : h("span", { class: "muted small" }, `${g.checkCount} step${g.checkCount === 1 ? "" : "s"}`),
        g.drift?.affectedChecks.length ? h("span", { class: "badge warn" }, `${g.drift.affectedChecks.length} step${g.drift.affectedChecks.length === 1 ? "" : "s"} may be outdated`) : null
      )
    )
  );
}

// ── One guide ────────────────────────────────────────────────────────────────

async function showGuide(guideId: string): Promise<void> {
  const client = await getClient();
  if (!client) return route();
  const firstLoad = openGuideId !== guideId;
  openGuideId = guideId;
  if (firstLoad) clear(main, loading("Opening the guide…"));
  let guide: GuideDetail;
  try {
    guide = await client.getGuide(guideId);
  } catch (e) {
    clear(main, h("button", { class: "link", onclick: () => void showList(client) }, "← All guides"), problem(e, () => void showGuide(guideId)));
    return;
  }
  const scroll = window.scrollY;
  renderGuide(client, guide);
  if (!firstLoad) window.scrollTo(0, scroll);
}

function renderGuide(client: Client, guide: GuideDetail): void {
  const ticks = new Map<string, CheckRow>(guide.myChecks.map((c) => [c.checkId, c]));
  const outdated = new Set(guide.drift?.affectedChecks ?? []);
  const allChecks = guide.content.sections.flatMap((s) => s.checks);
  const progressBox = h("div", { class: "stack" });
  const sectionCounts = new Map<string, HTMLElement>();

  const refreshProgress = () => {
    const done = allChecks.filter((c) => ticks.get(c.id)?.status === "done").length;
    const issues = allChecks.filter((c) => ticks.get(c.id)?.status === "issue").length;
    clear(progressBox, progressBar(done, issues, allChecks.length), h("span", { class: "muted small" }, progressText(done, issues, allChecks.length)));
    for (const s of guide.content.sections) {
      const n = s.checks.filter((c) => ticks.has(c.id)).length;
      const el = sectionCounts.get(s.id);
      if (el) el.textContent = `${n}/${s.checks.length}`;
    }
  };

  const ctx: GuideRenderContext = { client, guide, ticks, outdated, refreshProgress };

  const openInApp = h("a", { class: "small" }, "Open in ServiceDesk4u");
  void endpoints().then(({ appUrl }) => {
    openInApp.onclick = () => openTab(`${appUrl}${guidePath(guide.projectId, guide.id)}`);
  });

  clear(
    main,
    h(
      "div",
      { class: "head" },
      h("div", { class: "row between" }, h("button", { class: "link small", onclick: () => void showList(client) }, "← All guides"), openInApp),
      h("h1", {}, guide.title),
      h("div", { class: "row wrap" }, guide.status === "draft" ? h("span", { class: "badge" }, "Draft") : null, outdated.size ? h("span", { class: "badge warn" }, `${outdated.size} step${outdated.size === 1 ? "" : "s"} may be outdated`) : null),
      progressBox
    ),
    guide.permissions.canTick ? null : h("div", { class: "notice warn" }, "You can read this guide but not tick its steps here. Testers tick the published guides they're given."),
    aboutGuide(guide, ticks.size === 0),
    guide.content.sections.map((section, i) => renderSection(ctx, section, sectionCounts, i === firstOpenSection(guide, ticks)))
  );
  refreshProgress();
}

interface GuideRenderContext {
  client: Client;
  guide: GuideDetail;
  ticks: Map<string, CheckRow>;
  outdated: Set<string>;
  refreshProgress: () => void;
}

// The first section with a step not yet ticked.
function firstOpenSection(guide: GuideDetail, ticks: Map<string, CheckRow>): number {
  const i = guide.content.sections.findIndex((s) => s.checks.some((c) => !ticks.has(c.id)));
  return i === -1 ? 0 : i;
}

function aboutGuide(guide: GuideDetail, open: boolean): HTMLElement {
  const c = guide.content;
  const safeLink = (url: string) => /^https?:\/\//i.test(url);
  return h(
    "details",
    { class: "about", open },
    h("summary", {}, "Before you start"),
    c.intro ? h("p", { style: "margin-top:8px" }, c.intro) : null,
    c.setup.links.length ? [h("h3", {}, "Links"), h("ul", {}, c.setup.links.map((l) => h("li", {}, safeLink(l.url) ? h("a", { onclick: () => openTab(l.url) }, l.label) : `${l.label}: ${l.url}`)))] : null,
    c.setup.preconditions.length ? [h("h3", {}, "You'll need"), h("ul", {}, c.setup.preconditions.map((p) => h("li", {}, p)))] : null,
    c.setup.warnings.length ? c.setup.warnings.map((w) => h("div", { class: "notice warn", style: "margin-top:6px" }, w)) : null,
    c.personas.length
      ? [
          h("h3", {}, "Accounts to use"),
          c.personas.map((p) =>
            h(
              "div",
              { class: "persona" },
              h("strong", {}, p.name, p.role ? h("span", { class: "muted" }, ` · ${p.role}`) : null),
              p.purpose ? h("span", { class: "small muted" }, p.purpose) : null,
              p.login ? h("span", { class: "small" }, "Sign in as ", h("code", {}, p.login), " ", copyButton(p.login, "Copy")) : null,
              p.password ? h("span", { class: "small" }, "Password ", h("code", {}, "••••••"), " ", copyButton(p.password, "Copy password")) : null
            )
          ),
        ]
      : null,
    c.setup.resetInstructions ? [h("h3", {}, "Starting again"), h("p", { class: "small" }, c.setup.resetInstructions)] : null,
    c.knownBehaviours.length ? [h("h3", {}, "Not bugs (works as designed)"), h("ul", { class: "small" }, c.knownBehaviours.map((k) => h("li", {}, k)))] : null,
    c.suspectedIssues.length ? [h("h3", {}, "Watch out for"), h("ul", { class: "small" }, c.suspectedIssues.map((s) => h("li", {}, h("strong", {}, s.title), ` — ${s.detail}`)))] : null,
    c.reportChecklist.length ? [h("h3", {}, "When something fails, note"), h("ul", { class: "small" }, c.reportChecklist.map((r) => h("li", {}, r)))] : null
  );
}

function renderSection(ctx: GuideRenderContext, section: GuideSection, counts: Map<string, HTMLElement>, open: boolean): HTMLElement {
  const count = h("span", { class: "badge" });
  counts.set(section.id, count);
  return h(
    "details",
    { class: "section", open },
    h("summary", {}, h("span", { class: "grow" }, section.title), section.estimatedMinutes ? h("span", { class: "muted small" }, `${section.estimatedMinutes} min`) : null, count),
    h("div", { class: "section-body" }, section.intro ? h("p", { class: "muted small" }, section.intro) : null, section.checks.map((check) => renderCheck(ctx, check)))
  );
}

function renderCheck(ctx: GuideRenderContext, check: GuideCheck): HTMLElement {
  const { client, guide, ticks, outdated } = ctx;
  const card = h("div", { class: "check" });
  const persona = check.persona ? guide.content.personas.find((p) => p.key === check.persona) : undefined;
  let editingNote = false;

  const paint = () => {
    const tick = ticks.get(check.id);
    card.className = `check${tick ? ` ${tick.status}` : ""}`;
    clear(
      card,
      h(
        "div",
        { class: "row between" },
        h("span", { class: "check-title grow" }, check.title),
        outdated.has(check.id) ? h("span", { class: "badge warn", title: "The code behind this step changed since the guide was written" }, "may be outdated") : null,
        tick?.status === "done" ? h("span", { class: "badge ok" }, "Done") : tick?.status === "issue" ? h("span", { class: "badge bad" }, "Issue") : null
      ),
      persona ? h("span", { class: "small muted" }, `As ${persona.name}${persona.login ? ` (${persona.login})` : ""}`) : null,
      check.context ? h("span", { class: "small muted" }, check.context) : null,
      h(
        "ol",
        { class: "items" },
        check.items.map((item, i) =>
          h(
            "li",
            { class: `kind-${item.kind}` },
            h("span", { class: "n" }, item.kind === "blocked" ? "🚫" : item.kind === "info" ? "•" : `${i + 1}.`),
            h("span", {}, item.action, item.expected ? h("div", { class: "expected" }, `${item.kind === "blocked" ? "Should be stopped: " : "→ "}${item.expected}`) : null)
          )
        )
      ),
      tick?.status === "issue" && tick.note && !editingNote ? h("div", { class: "note" }, `Issue: ${tick.note}`) : null,
      ctx.guide.permissions.canTick ? actions() : null
    );
  };

  const save = async (status: CheckStatus | null, note?: string | null) => {
    const before = ticks.get(check.id);
    if (status) ticks.set(check.id, { checkId: check.id, status, note: note ?? null, bugId: before?.bugId ?? null, featureRequestId: before?.featureRequestId ?? null, updatedAt: new Date().toISOString() });
    else ticks.delete(check.id);
    editingNote = false;
    paint();
    ctx.refreshProgress();
    try {
      await client.setCheck(guide.id, check.id, status, status === "issue" ? note : null);
    } catch (e) {
      if (before) ticks.set(check.id, before);
      else ticks.delete(check.id);
      paint();
      ctx.refreshProgress();
      card.append(h("div", { class: "notice bad" }, errorText(e)));
    }
  };

  const actions = (): HTMLElement => {
    const tick = ticks.get(check.id);
    if (editingNote) {
      const note = h("textarea", { rows: 3, maxlength: 2000, placeholder: "What went wrong?" });
      note.value = tick?.note ?? "";
      setTimeout(() => note.focus());
      const saveIssue = h("button", { class: "bad on small", onclick: () => note.value.trim() && void save("issue", note.value.trim()) }, "Save issue");
      note.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) saveIssue.click();
      });
      return h("div", { class: "stack" }, note, h("div", { class: "actions" }, saveIssue, h("button", { class: "small", onclick: () => ((editingNote = false), paint()) }, "Cancel")));
    }
    if (tick?.status === "issue") {
      return h(
        "div",
        { class: "actions" },
        tick.bugId
          ? h("button", { class: "small", onclick: () => void endpoints().then(({ appUrl }) => openTab(`${appUrl}${bugPath(guide.projectId, tick.bugId!)}`)) }, "🐞 Bug linked · open")
          : h("button", { class: "primary small", onclick: () => void reportBug(guide, check, tick.note ?? "", card) }, "🐞 Report a bug"),
        h("button", { class: "small", onclick: () => ((editingNote = true), paint()) }, "Edit note"),
        h("button", { class: "ok small", onclick: () => void save("done") }, "✓ Works now"),
        h("button", { class: "link small", onclick: () => void save(null) }, "Clear")
      );
    }
    return h(
      "div",
      { class: "actions" },
      h("button", { class: `ok small${tick?.status === "done" ? " on" : ""}`, onclick: () => void save(tick?.status === "done" ? null : "done") }, "✓ Done"),
      h("button", { class: "bad small", onclick: () => ((editingNote = true), paint()) }, "⚠ Issue")
    );
  };

  paint();
  return card;
}

async function reportBug(guide: GuideDetail, check: GuideCheck, note: string, card: HTMLElement): Promise<void> {
  const context: GuideContext = {
    guideId: guide.id,
    guideTitle: guide.title,
    projectId: guide.projectId,
    checkId: check.id,
    checkTitle: check.title,
    note,
    items: check.items.map((i) => ({ action: i.action, expected: i.expected, kind: i.kind })),
  };
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const reply = await send({ type: "capture", tabId: tab?.id, guide: context });
  if (!reply.ok) card.append(h("div", { class: "notice bad" }, reply.error));
}

// ── Bits ─────────────────────────────────────────────────────────────────────

function progressBar(done: number, issues: number, total: number): HTMLElement {
  const pct = (n: number) => (total ? `${(n / total) * 100}%` : "0");
  return h("div", { class: "progress", role: "progressbar", "aria-valuenow": done + issues, "aria-valuemax": total }, h("span", { class: "done", style: `width:${pct(done)}` }), h("span", { class: "issue", style: `width:${pct(issues)}` }));
}

function progressText(done: number, issues: number, total: number): string {
  return `${done} of ${total} done${issues ? ` · ${issues} issue${issues === 1 ? "" : "s"}` : ""}`;
}

function copyButton(text: string, label: string): HTMLButtonElement {
  const b = h("button", { class: "link small" }, label);
  b.addEventListener("click", async () => {
    await navigator.clipboard.writeText(text);
    b.textContent = "Copied";
    setTimeout(() => (b.textContent = label), 1500);
  });
  return b;
}

