// src/session/session.ts
// session.html#<session id>: an exploratory testing session once it's over.
// The charter and the numbers, then the timeline (notes, pages, steps,
// errors, failed requests, screenshots) with filters. Each bug note can be
// reported as a bug with its screenshot and what happened just before it.
// AI turns the notes and steps into test cases to save in a suite. The whole
// session downloads as one HTML file (screenshots inside) or copies as
// Markdown for a ticket or a chat.
import { type Client, MAX_FLOW_VIDEO_MB, errorText, getClient, onAuthChanged } from "../shared/api";
import { getItem, saveCapture } from "../shared/captureStore";
import { $, clear, h, openTab } from "../shared/dom";
import { endpoints } from "../shared/settings";
import { signInForm } from "../shared/signin";
import { type CaseForm, casePath, caseForm, suitePicker } from "../shared/testCases";
import type { Capture, ExploreSession, SessionEvent, SessionEventKind, SessionShot } from "../shared/types";
import { KEEP_SESSIONS, type VideoMeta, recordingAt, recordingSeconds, videoFile, videoMeta } from "../shared/videoStore";
import { withDuration } from "../shared/webm";

const LABEL: Record<SessionEventKind, string> = {
  note: "📝 Note",
  bug: "🐞 Bug",
  question: "❓ Question",
  idea: "💡 Idea",
  start: "▶ Started",
  end: "■ Ended",
  step: "Step",
  page: "🌐 Page",
  error: "⚠ Console error",
  request: "⛔ Failed request",
  shot: "📸",
};
const NOTES = new Set<SessionEventKind>(["note", "bug", "question", "idea"]);
const MINOR = new Set<SessionEventKind>(["step", "error", "request"]);
type Filter = "all" | "notes" | "bug" | "question" | "idea" | "problems" | "pages";
const FILTERS: [Filter, string, (e: SessionEvent) => boolean][] = [
  ["all", "Everything", () => true],
  ["notes", "Notes", (e) => NOTES.has(e.kind)],
  ["bug", "🐞 Bugs", (e) => e.kind === "bug"],
  ["question", "❓ Questions", (e) => e.kind === "question"],
  ["idea", "💡 Ideas", (e) => e.kind === "idea"],
  ["problems", "⚠ Errors", (e) => e.kind === "error" || e.kind === "request"],
  ["pages", "🌐 Pages", (e) => e.kind === "page" || e.kind === "shot"],
];

let s: ExploreSession;
let video: VideoMeta | null = null; // the screen recording, if one was made
let player: HTMLVideoElement | null = null;
let stage: HTMLElement | null = null; // the player's place on the page
let playing = 0; // which recording the player has loaded
let filter: Filter = "all";
const shotCache = new Map<string, Promise<SessionShot | undefined>>();
const shot = (id: string) => {
  if (!shotCache.has(id)) shotCache.set(id, getItem<SessionShot>("shots", id).catch(() => undefined));
  return shotCache.get(id)!;
};

void start();

async function start(): Promise<void> {
  const { environment, apiUrl } = await endpoints();
  $("#env").classList.toggle("hidden", environment !== "test");
  $("#env").title = apiUrl;
  const found = await getItem<ExploreSession>("sessions", location.hash.slice(1)).catch(() => undefined);
  if (!found) {
    clear($("#left"), h("div", { class: "notice bad" }, "This session has expired (the newest 20 are kept)."));
    $("#right").remove();
    return;
  }
  s = found;
  video = await videoMeta(s.id).catch(() => null);
  $("#page").textContent = s.charter;
  document.title = `Session: ${s.charter.slice(0, 60)} · ServiceDesk4u`;
  renderLeft();
  void renderRight();
}

// ── Numbers and timeline ─────────────────────────────────────────────────────

const ended = () => s.endedAt ?? s.events.at(-1)?.t ?? s.createdAt;
const offset = (t: number) => {
  const sec = Math.max(0, Math.round((t - s.createdAt) / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
};
const count = (k: SessionEventKind) => s.events.filter((e) => e.kind === k).length;
const minutes = () => Math.max(1, Math.round((ended() - s.createdAt) / 60_000));

function renderLeft(): void {
  const left = $("#left");
  const timeline = h("div", { class: "timeline" });
  const chips = h("div", { class: "chips" });
  const paint = () => {
    clear(
      chips,
      FILTERS.map(([name, label, test]) => {
        const n = s.events.filter(test).length;
        return name !== "all" && !n
          ? null
          : h(
              "button",
              {
                class: filter === name ? "on" : "",
                onclick: () => {
                  filter = name;
                  paint();
                },
              },
              `${label} ${name === "all" ? "" : n}`.trim()
            );
      })
    );
    const test = FILTERS.find(([n]) => n === filter)![2];
    clear(timeline, s.events.filter(test).map(eventRow));
  };
  paint();
  const over = minutes() > s.timeboxMin;
  clear(
    left,
    h("h2", {}, s.charter),
    h("p", { class: "muted small", style: "margin:0" }, `${new Date(s.createdAt).toLocaleString()} · ${minutes()} of ${s.timeboxMin} min${over ? " (over the timebox)" : ""} · ${s.browser}`),
    h(
      "div",
      { class: "stats" },
      stat(count("bug"), "Bugs"),
      stat(count("question"), "Questions"),
      stat(count("idea"), "Ideas"),
      stat(count("note"), "Notes"),
      stat(count("page"), "Pages"),
      stat(count("error") + count("request"), "Errors"),
      stat(s.shotCount, "Screenshots")
    ),
    s.dropped ? h("div", { class: "notice warn" }, `The timeline was full: ${s.dropped} later step${s.dropped === 1 ? "" : "s"} and errors weren't kept. Your notes all were.`) : null,
    videoBox(),
    h(
      "div",
      { class: "row wrap" },
      h("button", { onclick: () => void downloadHtml() }, "⬇ Download report (HTML)"),
      h(
        "button",
        {
          onclick: async (e: Event) => {
            await navigator.clipboard.writeText(markdown());
            const b = e.currentTarget as HTMLButtonElement;
            b.textContent = "✓ Copied";
            setTimeout(() => (b.textContent = "Copy as Markdown"), 1500);
          },
        },
        "Copy as Markdown"
      )
    ),
    chips,
    timeline
  );
}

const stat = (n: number, label: string) => h("div", { class: "stat" }, h("div", { class: "n" }, String(n)), h("div", { class: "small muted" }, label));

// ── The screen recording ─────────────────────────────────────────────────────
// Played from what the side panel saved (shared/videoStore.ts). Clicking a time
// in the timeline plays the video from just before it.

const LEAD_IN_SECONDS = 3;
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds) % 60).padStart(2, "0")}`;
const megabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1_000_000))} MB`;

// A recording as a file that can be skipped through (see shared/webm.ts).
async function recordingFile(n: number): Promise<Blob | null> {
  const rec = video?.recordings.find((r) => r.n === n);
  const file = rec ? await videoFile(s.id, n) : null;
  return rec && file ? withDuration(file, recordingSeconds(rec) * 1000) : null;
}

async function loadRecording(n: number): Promise<boolean> {
  const file = await recordingFile(n);
  if (!file || !player) return false;
  if (player.src) URL.revokeObjectURL(player.src);
  player.src = URL.createObjectURL(file);
  playing = n;
  return true;
}

async function watchFrom(t: number): Promise<void> {
  if (!video || !player) return;
  const at = recordingAt(video, t);
  if (!at) return;
  if (playing !== at.n && !(await loadRecording(at.n))) return;
  player.currentTime = Math.max(0, at.seconds - LEAD_IN_SECONDS);
  void player.play().catch(() => undefined);
  // Scrolled past the video: play it in the corner, so the timeline stays put.
  const box = stage?.getBoundingClientRect();
  if (box && (box.bottom < box.height / 2 || box.top > window.innerHeight - box.height / 2)) float(true);
}

// While it floats, its place on the page keeps its height, so nothing jumps.
function float(on: boolean): void {
  if (!stage || stage.classList.contains("floating") === on) return;
  stage.style.height = on ? `${stage.offsetHeight}px` : "";
  stage.classList.toggle("floating", on);
}

async function downloadVideo(): Promise<void> {
  const file = await recordingFile(playing);
  if (!file) return;
  const part = video && video.recordings.length > 1 ? `-part${playing}` : "";
  const a = h("a", { href: URL.createObjectURL(file), download: `session-${new Date(s.createdAt).toISOString().slice(0, 10)}-${s.charter.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}${part}.webm` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

function videoBox(): HTMLElement | null {
  const meta = video;
  const recordings = meta?.recordings.filter((r) => r.chunks > 0) ?? [];
  if (!meta || !recordings.length) return null;
  player = h("video", { controls: true, preload: "metadata", class: "player" });
  const picker =
    recordings.length > 1
      ? h(
          "select",
          { onchange: (e: Event) => void loadRecording(Number((e.currentTarget as HTMLSelectElement).value)) },
          recordings.map((r) => h("option", { value: r.n }, `Part ${r.n}: ${new Date(r.startedAt).toLocaleTimeString()}, ${clock(recordingSeconds(r))}`))
        )
      : null;
  const bytes = recordings.reduce((n, r) => n + r.bytes, 0);
  const seconds = recordings.reduce((n, r) => n + recordingSeconds(r), 0);
  const shareBox = h("div", { class: "stack hidden" });
  const close = h(
    "button",
    {
      class: "small close",
      title: "Close the small player",
      onclick: () => {
        player?.pause();
        float(false);
      },
    },
    "✕"
  );
  stage = h("div", { class: "stage" }, h("div", {}, player, close));
  // Scrolled back up to its place: it goes back there.
  new IntersectionObserver(([entry]) => entry!.intersectionRatio >= 0.5 && float(false), { threshold: 0.5 }).observe(stage);
  void loadRecording(recordings[0]!.n);
  return h(
    "div",
    { class: "video-box" },
    h(
      "div",
      { class: "row between" },
      h("strong", { class: "small" }, `🎥 Screen recording · ${clock(seconds)} · ${megabytes(bytes)}`),
      h(
        "div",
        { class: "row" },
        picker,
        h("button", { class: "small", onclick: () => void downloadVideo() }, "⬇ Download video"),
        h(
          "button",
          {
            class: "small primary",
            title: "Put it on a project's Flow videos tab, so the team can watch how it's done",
            onclick: () => {
              const opening = shareBox.classList.contains("hidden");
              shareBox.classList.toggle("hidden", !opening);
              if (opening) void shareForm(shareBox);
            },
          },
          "↗ Share to a project"
        )
      )
    ),
    stage,
    shareBox,
    h("div", { class: "muted small" }, `Click a time in the timeline to watch from there. It's kept in this browser for your last ${KEEP_SESSIONS} sessions with a recording: download it to keep it, or share it to a project.`)
  );
}

// Sends the recording in the player to a project, as a flow video: it shows on
// the project's "Flow videos" tab in ServiceDesk4u for everyone on it.
async function shareForm(box: HTMLElement): Promise<void> {
  clear(box, h("div", { class: "loading" }, h("span", { class: "spinner" }), "Loading your projects…"));
  const client = await getClient();
  if (!client) return void clear(box, h("div", { class: "notice warn" }, "Sign in to ServiceDesk4u (on the right) to share the video."));
  let projects: Awaited<ReturnType<Client["listProjects"]>>;
  try {
    projects = await client.listProjects();
  } catch (e) {
    return void clear(box, h("div", { class: "notice bad" }, errorText(e)));
  }
  const rec = video?.recordings.find((r) => r.n === playing);
  if (!rec) return void clear(box, h("div", { class: "notice bad" }, "There's no video to share."));
  const tooBig = rec.bytes > MAX_FLOW_VIDEO_MB * 1_000_000;
  const project = h("select", {}, h("option", { value: "" }, "Choose a project…"), projects.map((p) => h("option", { value: p.id }, p.name)));
  if (s.projectId && projects.some((p) => p.id === s.projectId)) project.value = s.projectId;
  const title = h("input", { type: "text", maxlength: 200, value: s.charter.split("\n")[0]!.slice(0, 200) });
  const description = h("textarea", { rows: 3, maxlength: 2000, placeholder: "What it shows: the flow, and anything to look out for" });
  const pageUrl = s.events.find((e) => e.url && e.t >= rec.startedAt)?.url ?? s.events.find((e) => e.url)?.url;
  const status = h("div");
  const send: HTMLButtonElement = h("button", { class: "primary", disabled: tooBig }, tooBig ? "Too large to share" : `Share ${megabytes(rec.bytes)}`);
  send.addEventListener("click", async () => {
    clear(status);
    if (!project.value) return void status.append(h("div", { class: "notice warn" }, "Choose a project."));
    if (!title.value.trim()) return void status.append(h("div", { class: "notice warn" }, "Give the video a title."));
    send.disabled = true;
    send.textContent = `Sending ${megabytes(rec.bytes)}…`;
    try {
      const file = await recordingFile(rec.n);
      if (!file) throw new Error("The video is no longer kept in this browser.");
      const part = video && video.recordings.length > 1 ? ` (part ${rec.n})` : "";
      const created = await client.shareFlowVideo(
        {
          projectId: project.value,
          title: `${title.value.trim()}${part}`.slice(0, 200),
          description: description.value.trim() || undefined,
          pageUrl: pageUrl?.slice(0, 500),
          durationSeconds: Math.round(recordingSeconds(rec)),
        },
        file,
        `flow-${new Date(rec.startedAt).toISOString().slice(0, 10)}.webm`
      );
      const { appUrl } = await endpoints();
      const link = `${appUrl}/projects/${project.value}?tab=flow-videos&video=${created.id}`;
      clear(box, h("div", { class: "notice ok" }, "✅ Shared. It's on the project's Flow videos tab. ", h("a", { onclick: () => openTab(link) }, "Open it")));
    } catch (e) {
      send.disabled = false;
      send.textContent = `Share ${megabytes(rec.bytes)}`;
      status.append(h("div", { class: "notice bad" }, errorText(e)));
    }
  });
  clear(
    box,
    h("label", { class: "field" }, "Project", project),
    h("label", { class: "field" }, "Title", title),
    h("label", { class: "field" }, "What it shows (optional)", description),
    tooBig
      ? h("div", { class: "notice warn" }, `This recording is ${megabytes(rec.bytes)}; ServiceDesk4u takes up to ${MAX_FLOW_VIDEO_MB} MB. Download it instead, or record the flow on its own (a shorter recording).`)
      : h("div", { class: "muted small" }, "Everyone on the project can watch it. Check it doesn't show anything private first."),
    h("div", { class: "row" }, send),
    status
  );
}

function eventRow(e: SessionEvent): HTMLElement {
  const at = h("span", { class: "at" }, offset(e.t));
  if (video && recordingAt(video, e.t)) {
    at.classList.add("seek");
    at.title = "Watch from here";
    at.addEventListener("click", () => void watchFrom(e.t));
  }
  const row = h("div", { class: `ev ${e.kind}${MINOR.has(e.kind) ? " minor" : ""}` }, at);
  if (NOTES.has(e.kind)) {
    row.append(h("strong", { class: "small" }, LABEL[e.kind]), h("div", { class: "note-text" }, e.text));
    if (e.url) row.append(h("span", { class: "muted small ellipsis" }, e.url));
    if (e.kind === "bug") row.append(h("div", {}, h("button", { class: "small primary", onclick: () => void reportBug(e) }, "Report as bug…")));
  } else if (e.kind === "page") {
    row.append(h("span", {}, h("strong", {}, "🌐 "), e.text, e.url && e.url !== e.text ? h("span", { class: "muted small" }, ` — ${e.url}`) : null));
  } else if (e.kind === "start" || e.kind === "end") {
    row.append(h("strong", { class: "small" }, LABEL[e.kind]));
  } else if (e.kind !== "shot") {
    row.append(
      h(
        "span",
        {},
        e.kind === "step" ? "" : `${LABEL[e.kind]}: `,
        e.text,
        // A click: what it did, with the answers behind the badge on hover (FR-20261208-417).
        e.effect ? h("span", { class: `effect ${e.effect.verdict}`, title: e.effect.facts.join("\n") }, e.effect.badge) : null
      )
    );
  } else {
    row.append(h("span", { class: "small muted" }, `📸 ${e.text}`));
  }
  if (e.shotId) {
    const img = h("img", { class: "thumb", alt: "Screenshot", loading: "lazy" });
    void shot(e.shotId).then((sh) => (sh ? (img.src = sh.dataUrl) : img.replaceWith(h("span", { class: "muted small" }, "(screenshot no longer kept)"))));
    img.addEventListener("click", () => {
      const box = h("div", { class: "lightbox", onclick: () => box.remove() }, h("img", { src: img.src, alt: "Screenshot" }));
      document.body.append(box);
    });
    row.append(img);
  }
  return row;
}

// ── Report a bug note ───────────────────────────────────────────────────────

// The screenshot of the note, or the nearest one within a minute.
async function nearestShot(e: SessionEvent): Promise<SessionShot | undefined> {
  if (e.shotId) return shot(e.shotId);
  const candidates = s.events.filter((x) => x.shotId && Math.abs(x.t - e.t) < 60_000).sort((a, b) => Math.abs(a.t - e.t) - Math.abs(b.t - e.t));
  return candidates[0]?.shotId ? shot(candidates[0].shotId) : undefined;
}

async function reportBug(e: SessionEvent): Promise<void> {
  const before = s.events.filter((x) => x.t <= e.t + 5_000 && x.t >= e.t - 120_000);
  const page = [...s.events].reverse().find((x) => x.kind === "page" && x.t <= e.t);
  const picture = await nearestShot(e);
  const capture: Capture = {
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    tabId: null,
    url: e.url ?? page?.url ?? "",
    title: page?.text ?? "",
    screenshot: picture?.dataUrl ?? null,
    screenshotError: picture ? null : "No screenshot was taken near this note.",
    browser: s.browser,
    page: null,
    log: {
      console: before.filter((x) => x.kind === "error").map((x) => ({ t: x.t, level: "error" as const, message: x.text, url: x.url ?? "" })),
      network: [],
      steps: before.filter((x) => x.kind === "step").map((x) => ({ t: x.t, text: x.text, url: x.url ?? "" })),
    },
    recording: before.some((x) => x.kind === "step" || x.kind === "error"),
    guide: null,
    selectionText: null,
    run: null,
    evidenceFor: null,
    fullPage: false,
    replay: null,
    replayInfo: null,
    sessionNote: { sessionId: s.id, charter: s.charter, text: noteForReport(e, before), projectId: s.projectId },
  };
  await saveCapture(capture);
  await chrome.tabs.create({ url: chrome.runtime.getURL(`report.html#${capture.id}`) });
}

function noteForReport(e: SessionEvent, before: SessionEvent[]): string {
  const failed = before.filter((x) => x.kind === "request").map((x) => `- ${x.text}`);
  return [e.text, failed.length ? `\nFailed requests just before:\n${failed.slice(-5).join("\n")}` : "", `\n(Found in an exploratory session: ${s.charter.slice(0, 200)})`].join("");
}

// ── Test cases with AI ───────────────────────────────────────────────────────

async function renderRight(): Promise<void> {
  const right = $("#right");
  const client = await getClient();
  if (!client) {
    clear(right, h("h2", {}, "Test cases from this session"), h("p", { class: "muted" }, "Sign in to turn this session into test cases."), await signInForm(() => void renderRight()));
    onAuthChanged(() => void renderRight());
    return;
  }
  clear(right, h("h2", {}, "Test cases from this session"), h("div", { class: "loading" }, h("span", { class: "spinner" }), "Loading your projects…"));
  let picker: Awaited<ReturnType<typeof suitePicker>>;
  try {
    picker = await suitePicker(client, s.events.find((e) => e.url)?.url, s.projectId);
  } catch (e) {
    clear(right, h("div", { class: "notice bad" }, errorText(e)), h("button", { onclick: () => void renderRight() }, "Try again"));
    return;
  }
  const notes = s.events.filter((e) => NOTES.has(e.kind)).length;
  const steps = count("step");
  const status = h("div");
  const cases = h("div", { class: "stack" });
  const go = h("button", { class: "primary", disabled: !notes && !steps }, "✨ Draft test cases with AI");
  go.addEventListener("click", () => void draft(client, picker, go, status, cases));
  clear(
    right,
    h("h2", {}, "Test cases from this session"),
    h("p", { class: "muted small", style: "margin:0" }, notes || steps ? `The assistant reads your charter, ${notes} note${notes === 1 ? "" : "s"} and ${steps} recorded step${steps === 1 ? "" : "s"} (not the screenshots or errors) and suggests up to 8 test cases worth keeping. Each bug note becomes a case that checks the right behaviour.` : "There are no notes or recorded steps to write test cases from."),
    picker.el,
    go,
    status,
    cases
  );
}

function aiNotes(): string {
  const lines = s.events
    .filter((e) => NOTES.has(e.kind) || e.kind === "page")
    .map((e) => (e.kind === "page" ? `[${offset(e.t)}] Opened: ${e.text}${e.url ? ` (${pathOf(e.url)})` : ""}` : `[${offset(e.t)}] ${e.kind.toUpperCase()}: ${e.text}`));
  let text = lines.join("\n");
  // Keep the notes when it's long: drop the page lines first, then trim.
  if (text.length > 8000) text = s.events.filter((e) => NOTES.has(e.kind)).map((e) => `[${offset(e.t)}] ${e.kind.toUpperCase()}: ${e.text}`).join("\n");
  return text.length > 8000 ? `${text.slice(0, 7990)}…` : text;
}

const pathOf = (url: string) => {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
};

async function draft(client: Client, picker: Awaited<ReturnType<typeof suitePicker>>, button: HTMLButtonElement, status: HTMLElement, box: HTMLElement): Promise<void> {
  clear(status);
  if (!picker.projectId()) return void status.append(h("div", { class: "notice warn" }, "Choose a project first."));
  button.disabled = true;
  button.textContent = "✨ Writing…";
  const stepTexts = s.events.filter((e) => e.kind === "step").map((e) => e.text.slice(0, 300));
  // Up to 120 steps: an even spread across the session when there were more.
  const steps = stepTexts.length <= 120 ? stepTexts : Array.from({ length: 120 }, (_, i) => stepTexts[Math.floor((i * stepTexts.length) / 120)]!);
  try {
    const result = await client.draftTestCases({
      projectId: picker.projectId(),
      suiteId: picker.suiteId() || undefined,
      source: "session",
      steps: steps.length ? steps : undefined,
      notes: aiNotes() || undefined,
      intent: s.charter.slice(0, 1000),
      pageAddress: s.events.find((e) => e.url)?.url?.slice(0, 500),
    });
    status.append(h("div", { class: "notice info" }, `✨ ${result.cases.length} test case${result.cases.length === 1 ? "" : "s"} drafted. Edit, untick the ones you don't want, then save.`));
    renderCases(client, picker, box, result.cases);
  } catch (e) {
    status.append(h("div", { class: "notice bad" }, errorText(e)));
  }
  button.disabled = false;
  button.textContent = "✨ Draft again";
}

function renderCases(client: Client, picker: Awaited<ReturnType<typeof suitePicker>>, box: HTMLElement, drafted: Parameters<typeof caseForm>[0][]): void {
  const rows: { form: CaseForm; tick: HTMLInputElement; card: HTMLElement; saved: boolean }[] = drafted.map((c) => {
    const form = caseForm(c);
    const tick = h("input", { type: "checkbox", checked: true });
    const card = h("div", { class: "case-card" }, h("label", { class: "row small" }, tick, h("strong", {}, "Save this one"), c?.basedOn ? h("span", { class: "muted ellipsis", title: c.basedOn }, `· from: ${c.basedOn}`) : null), form.el);
    return { form, tick, card, saved: false };
  });
  const save = h("button", { class: "primary block" });
  const result = h("div", { class: "stack" });
  const refresh = () => {
    const n = rows.filter((r) => r.tick.checked && !r.saved).length;
    save.disabled = !n || !picker.suiteId();
    save.textContent = !picker.suiteId() ? "Choose a suite to save" : n ? `Save ${n} test case${n === 1 ? "" : "s"}` : "Nothing left to save";
  };
  rows.forEach((r) => r.tick.addEventListener("change", refresh));
  picker.onChange(refresh);
  refresh();
  save.addEventListener("click", async () => {
    clear(result);
    if (!picker.confirmSite()) return;
    save.disabled = true;
    const { appUrl } = await endpoints();
    const todo = rows.filter((r) => r.tick.checked && !r.saved);
    for (const [i, r] of todo.entries()) {
      save.textContent = `Saving ${i + 1} of ${todo.length}…`;
      const body = r.form.read(picker.suiteId());
      if (typeof body === "string") {
        result.append(h("div", { class: "notice bad" }, `“${r.form.el.querySelector<HTMLInputElement>("input")?.value || "Untitled"}”: ${body}`));
        continue;
      }
      try {
        const created = await client.createTestCase(body);
        r.saved = true;
        r.tick.disabled = true;
        r.card.classList.add("saved");
        const link = `${appUrl}${casePath(picker.projectId(), body.suite, created.id)}`;
        r.card.prepend(h("div", { class: "notice ok" }, "✅ Saved. ", h("a", { onclick: () => openTab(link) }, "Open")));
      } catch (e) {
        result.append(h("div", { class: "notice bad" }, `“${body.title}”: ${errorText(e)}`));
      }
    }
    refresh();
  });
  clear(box, ...rows.map((r) => r.card), save, result);
}

// ── Export ──────────────────────────────────────────────────────────────────

function markdown(): string {
  const lines = [`## Exploratory session: ${s.charter}`, "", `${new Date(s.createdAt).toLocaleString()} · ${minutes()} of ${s.timeboxMin} min · ${s.browser}`, ""];
  lines.push(`**${count("bug")}** bugs · **${count("question")}** questions · **${count("idea")}** ideas · **${count("note")}** notes · **${count("page")}** pages · **${count("error") + count("request")}** errors`, "");
  for (const kind of ["bug", "question", "idea", "note"] as const) {
    const items = s.events.filter((e) => e.kind === kind);
    if (!items.length) continue;
    lines.push(`### ${LABEL[kind]}s`, ...items.map((e) => `- \`${offset(e.t)}\` ${e.text.replace(/\n+/g, " ")}${e.url ? ` (${pathOf(e.url)})` : ""}`), "");
  }
  const pages = [...new Set(s.events.filter((e) => e.kind === "page").map((e) => e.url ?? e.text))];
  if (pages.length) lines.push("### Pages visited", ...pages.map((p) => `- ${p}`), "");
  return lines.join("\n");
}

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

async function downloadHtml(): Promise<void> {
  const items: string[] = [];
  for (const e of s.events) {
    const picture = e.shotId ? await shot(e.shotId) : undefined;
    const img = picture ? `<img src="${picture.dataUrl}" alt="Screenshot">` : "";
    const cls = NOTES.has(e.kind) ? `note ${e.kind}` : MINOR.has(e.kind) ? "minor" : e.kind;
    items.push(`<li class="${cls}"><time>${offset(e.t)}</time><b>${esc(LABEL[e.kind])}</b> ${esc(e.text)}${e.effect ? ` <em>(${esc(e.effect.badge)})</em>` : ""}${e.url ? `<div class="url">${esc(e.url)}</div>` : ""}${img}</li>`);
  }
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(`Session: ${s.charter.slice(0, 80)}`)}</title>
<style>body{font:14px/1.5 system-ui,sans-serif;max-width:900px;margin:24px auto;padding:0 16px;color:#1b1f27}h1{font-size:20px}.meta{color:#5f6774}
.stats{display:flex;gap:16px;flex-wrap:wrap;margin:12px 0}.stats div{background:#f6f7f9;border-radius:8px;padding:8px 12px}.stats b{font-size:18px;display:block}
ol{list-style:none;padding:0;border-left:2px solid #e3e6eb;margin-left:56px}li{position:relative;padding:6px 0 6px 14px}time{position:absolute;left:-58px;width:48px;text-align:right;color:#5f6774;font:12px monospace}
li.minor{color:#5f6774;font-size:12px}li.note{background:#fff;border:1px solid #e3e6eb;border-radius:8px;margin:4px 0;padding:8px 12px;white-space:pre-wrap}li.bug{border-color:#c0352b}
.url{color:#5f6774;font-size:12px}img{display:block;max-width:100%;border:1px solid #e3e6eb;border-radius:6px;margin-top:6px}</style></head><body>
<h1>${esc(s.charter)}</h1><p class="meta">${esc(new Date(s.createdAt).toLocaleString())} · ${minutes()} of ${s.timeboxMin} min · ${esc(s.browser)} · exported from ServiceDesk4u</p>
<div class="stats"><div><b>${count("bug")}</b>Bugs</div><div><b>${count("question")}</b>Questions</div><div><b>${count("idea")}</b>Ideas</div><div><b>${count("note")}</b>Notes</div><div><b>${count("page")}</b>Pages</div><div><b>${count("error") + count("request")}</b>Errors</div></div>
<ol>${items.join("\n")}</ol></body></html>`;
  const a = h("a", { href: URL.createObjectURL(new Blob([html], { type: "text/html" })), download: `session-${new Date(s.createdAt).toISOString().slice(0, 10)}-${s.charter.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}.html` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
