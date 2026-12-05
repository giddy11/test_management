// src/report/report.ts
// report.html#<captureId>: the tester marks up the screenshot and writes the
// bug, with the AI's draft if they want it, a check for similar tickets, and
// the browser log attached. Creates the bug in ServiceDesk4u, uploads the
// attachments, and links it to the guide step it came from.
import { ApiError, Client, errorText, getClient, onAuthChanged } from "../shared/api";
import { $, clear, h, openTab } from "../shared/dom";
import { endpoints } from "../shared/settings";
import { signInForm } from "../shared/signin";
import { BUG_PRIORITIES, BUG_SEVERITIES, type BugDraft, type BugDraftField, type Capture, type Project, type SimilarTicket } from "../shared/types";
import { GUIDE_CHANGED_KEY, bugPath } from "../shared/work";
import { Annotator, COLORS, blobToDataUrl, loadImage, screenshotByScreenShare, type Tool } from "./annotate";
import { environmentLine, hasLog, logCounts, logSummaryForAi, logText, pageAddress, recordedSteps } from "./logText";

const captureId = location.hash.slice(1);
let capture: Capture;
let annotator: Annotator | null = null;
let signedIn: boolean | null = null;
let submitted = false;
let dirty = false;

void init();

async function init(): Promise<void> {
  const { environment, apiUrl } = await endpoints();
  $("#env").classList.toggle("hidden", environment !== "test");
  $("#env").title = apiUrl;

  const stored = captureId ? ((await chrome.storage.session.get(`capture:${captureId}`))[`capture:${captureId}`] as Capture | undefined) : undefined;
  capture = stored ?? blankCapture();
  $("#page").textContent = capture.url ? `${capture.title ? `${capture.title} — ` : ""}${pageAddress(capture.url)}` : "";

  await setScreenshot(capture.screenshot);
  document.addEventListener("paste", onPaste);
  window.addEventListener("beforeunload", (e) => {
    if (dirty && !submitted) e.preventDefault();
  });

  await renderRight();
  // Re-render only when signing in or out, not on a token refresh.
  onAuthChanged(async () => {
    const now = Boolean(await getClient());
    if (now !== signedIn) void renderRight();
  });
}

function blankCapture(): Capture {
  return {
    id: "",
    createdAt: Date.now(),
    tabId: null,
    url: "",
    title: "",
    screenshot: null,
    screenshotError: "This capture has expired (Chrome was restarted or newer captures replaced it).",
    browser: "",
    page: null,
    log: { console: [], network: [], steps: [] },
    recording: false,
    guide: null,
    selectionText: null,
  };
}

// ── Screenshot ───────────────────────────────────────────────────────────────

async function setScreenshot(dataUrl: string | null): Promise<void> {
  const wrap = $("#shot");
  const toolbar = $("#toolbar");
  const hint = $("#shot-hint");
  const upload = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", class: "hidden" });
  upload.addEventListener("change", async () => {
    const file = upload.files?.[0];
    if (file) await setScreenshot(await blobToDataUrl(file));
  });
  const takeAnother = async () => {
    try {
      await setScreenshot(await screenshotByScreenShare());
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "NotAllowedError")) alert(errorText(e));
    }
  };

  if (!dataUrl) {
    annotator = null;
    clear(toolbar);
    clear(
      wrap,
      h(
        "div",
        { class: "no-shot" },
        h("div", { style: "font-size:32px" }, "🖼️"),
        h("strong", {}, "No screenshot yet"),
        capture.screenshotError ? h("span", { class: "muted small" }, friendlyScreenshotError(capture.screenshotError)) : null,
        h("div", { class: "row wrap" }, h("button", { class: "primary", onclick: takeAnother }, "Take a screenshot"), h("button", { onclick: () => upload.click() }, "Upload an image")),
        h("span", { class: "muted small" }, "Or paste one with Ctrl+V."),
        upload
      )
    );
    hint.textContent = "Tip: press Alt+Shift+B on the page you're testing to capture it with a screenshot straight away.";
    return;
  }

  const image = await loadImage(dataUrl);
  annotator = new Annotator(wrap, image);
  annotator.onChange = () => (dirty = true);

  const toolButtons = new Map<Tool, HTMLButtonElement>();
  const tools: [Tool, string, string][] = [
    ["box", "▭ Box", "Draw a box around something"],
    ["arrow", "➚ Arrow", "Point at something"],
    ["pen", "✎ Pen", "Draw freehand"],
    ["text", "T Text", "Click where the text should go"],
    ["hide", "▦ Hide", "Pixelate anything private"],
  ];
  const swatches = COLORS.map((color) => {
    const b = h("button", { class: `swatch${color === annotator!.color ? " on" : ""}`, title: color, style: `background:${color}`, "aria-label": `Colour ${color}` });
    b.addEventListener("click", () => {
      annotator!.color = color;
      swatches.forEach((s) => s.classList.toggle("on", s === b));
    });
    return b;
  });
  clear(
    toolbar,
    tools.map(([tool, label, title]) => {
      const b = h("button", { class: `small${tool === annotator!.tool ? " on" : ""}`, title }, label);
      b.addEventListener("click", () => {
        annotator!.tool = tool;
        toolButtons.forEach((other, t) => other.classList.toggle("on", t === tool));
      });
      toolButtons.set(tool, b);
      return b;
    }),
    h("span", { class: "sep" }),
    swatches,
    h("span", { class: "sep" }),
    h("button", { class: "small", onclick: () => annotator?.undo() }, "Undo"),
    h("button", { class: "small", onclick: () => annotator?.clear() }, "Clear"),
    h("span", { class: "sep" }),
    h("button", { class: "small", onclick: takeAnother, title: "Pick a tab or window to capture" }, "Retake"),
    h("button", { class: "small", onclick: () => upload.click() }, "Upload"),
    upload
  );
  hint.textContent = "Drag on the screenshot to mark it up. Use Hide over anything private before you send it.";
}

function friendlyScreenshotError(error: string): string {
  if (/activeTab|all_urls|permission/i.test(error)) return "Chrome only lets the extension screenshot a page right after you click its icon, use the shortcut or right-click the page.";
  return error;
}

async function onPaste(e: ClipboardEvent): Promise<void> {
  const target = e.target as HTMLElement | null;
  if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
  const file = Array.from(e.clipboardData?.files ?? []).find((f) => f.type.startsWith("image/"));
  if (!file) return;
  e.preventDefault();
  await setScreenshot(await blobToDataUrl(file));
  dirty = true;
}

// ── The form ─────────────────────────────────────────────────────────────────

async function renderRight(): Promise<void> {
  const right = $("#right");
  const client = await getClient();
  signedIn = Boolean(client);
  if (!client) {
    clear(right, await signInForm(() => void renderRight()));
    return;
  }
  clear(right, h("div", { class: "loading" }, h("span", { class: "spinner" }), "Loading your projects…"));
  let projects: Project[];
  try {
    projects = await client.listProjects();
  } catch (e) {
    clear(right, h("div", { class: "notice bad" }, errorText(e)), h("button", { onclick: () => void renderRight() }, "Try again"));
    return;
  }
  if (!projects.length) {
    clear(right, h("div", { class: "notice warn" }, "You're not in any ServiceDesk4u project yet, so there's nowhere to file the bug."));
    return;
  }
  await buildForm(right, client, projects);
}

async function buildForm(right: HTMLElement, client: Client, projects: Project[]): Promise<void> {
  const g = capture.guide;
  const host = capture.url ? safeHost(capture.url) : "";
  const remembered = host ? ((await chrome.storage.local.get(`projectFor:${host}`))[`projectFor:${host}`] as string | undefined) : undefined;
  const initialProject = g?.projectId ?? (projects.some((p) => p.id === remembered) ? remembered : projects.length === 1 ? projects[0]!.id : "");

  // Fields
  const project = h("select", { disabled: Boolean(g) }, h("option", { value: "" }, "Choose a project…"), projects.map((p) => h("option", { value: p.id }, p.name)));
  project.value = initialProject ?? "";
  const rough = h("textarea", { rows: 3, maxlength: 3000, placeholder: "In your own words: what did you do, and what went wrong?" });
  if (capture.selectionText) rough.value = `Text on the page: "${capture.selectionText}"\n`;
  const title = h("input", { type: "text", maxlength: 200, placeholder: "What's broken, in one line", value: g ? `${g.checkTitle}: ${g.note}`.slice(0, 200) : "" });
  const description = h("textarea", { rows: 4, maxlength: 2600, placeholder: "What happened, and anything that helps someone find it" });
  const steps = h("textarea", { rows: 6, placeholder: "One step per line" });
  steps.value = (g ? g.items.map((i) => i.action) : recordedSteps(capture)).join("\n");
  const expected = h("textarea", { rows: 2, maxlength: 2000, placeholder: "What should have happened" });
  expected.value = g ? g.items.filter((i) => i.expected).map((i) => i.expected!).join("\n").slice(0, 2000) : "";
  const actual = h("textarea", { rows: 2, maxlength: 2000, placeholder: "What happened instead" });
  actual.value = g?.note ?? "";
  const environment = h("input", { type: "text", maxlength: 255, value: capture.url ? environmentLine(capture) : "" });
  const severity = h("select", {}, BUG_SEVERITIES.map((s) => h("option", { value: s }, s)));
  severity.value = "Minor";
  const priority = h("select", {}, BUG_PRIORITIES.map((p) => h("option", { value: p }, p)));
  priority.value = "Medium";

  const labels: Record<BugDraftField, HTMLLabelElement> = {
    title: h("label", { class: "field" }, "Title", title),
    description: h("label", { class: "field" }, "Description", description),
    stepsToReproduce: h("label", { class: "field" }, "Steps to reproduce", h("span", { class: "hint" }, g ? "From the guide step. Edit freely." : capture.log.steps.length ? "From the clicks the extension recorded. Edit freely." : "One per line."), steps),
    expectedBehavior: h("label", { class: "field" }, "Expected", expected),
    actualBehavior: h("label", { class: "field" }, "Actual", actual),
    environment: h("label", { class: "field" }, "Environment", environment),
    severity: h("label", { class: "field" }, "Severity", severity),
    priority: h("label", { class: "field" }, "Priority", priority),
  };
  for (const label of Object.values(labels)) {
    label.addEventListener("input", () => {
      label.classList.remove("ai-check");
      dirty = true;
    });
  }
  rough.addEventListener("input", () => (dirty = true));

  // AI drafting
  const aiStatus = h("div", { class: "small hidden" });
  const followUps = h("div", { class: "stack hidden" });
  let questions: { question: string; input: HTMLInputElement }[] = [];
  const draftButton = h("button", { class: "primary" }, "✨ Draft with AI");
  draftButton.addEventListener("click", async () => {
    if (!project.value) return showError("Choose a project first.");
    const roughText = [rough.value.trim(), g ? `Found while testing "${g.guideTitle}", step "${g.checkTitle}". The tester noted: ${g.note}` : "", logSummaryForAi(capture)]
      .filter(Boolean)
      .join("\n\n")
      .slice(0, 3000);
    const images = annotator && includeShot.checked ? [await aiImage(annotator)] : [];
    const form = trimmed({
      title: title.value,
      description: description.value,
      stepsToReproduce: stepLines(steps.value),
      expectedBehavior: expected.value,
      actualBehavior: actual.value,
      environment: environment.value,
    });
    if (!roughText && !images.length && !form.title && !form.description) return showError("Describe the problem first, in a sentence or two.");
    const answers = questions.filter((q) => q.input.value.trim()).map((q) => ({ question: q.question.slice(0, 300), answer: q.input.value.trim().slice(0, 1000) }));

    draftButton.disabled = true;
    draftButton.textContent = "Drafting…";
    aiStatus.className = "small muted";
    aiStatus.textContent = "The AI is writing the report. This takes a few seconds.";
    try {
      const draft = await client.draftBug({ projectId: project.value, roughDescription: roughText || undefined, form, answers: answers.length ? answers : undefined, images: images.length ? images : undefined });
      applyDraft(draft);
    } catch (e) {
      aiStatus.className = "notice bad";
      aiStatus.textContent = e instanceof ApiError && e.status === 403 ? "Your account can't use the AI here (it needs the Use AI permission). You can still write the bug yourself." : errorText(e);
    } finally {
      draftButton.disabled = false;
      draftButton.textContent = "✨ Draft again";
    }
  });

  function applyDraft(d: BugDraft): void {
    title.value = d.title || title.value;
    description.value = d.description || description.value;
    if (d.stepsToReproduce.length) steps.value = d.stepsToReproduce.join("\n");
    expected.value = d.expectedBehavior || expected.value;
    actual.value = d.actualBehavior || actual.value;
    if (!environment.value.trim() && d.environment) environment.value = d.environment;
    if (d.severity) severity.value = d.severity;
    if (d.priority) priority.value = d.priority;
    Object.values(labels).forEach((l) => l.classList.remove("ai-check"));
    for (const f of d.needsConfirmation) labels[f]?.classList.add("ai-check");
    dirty = true;

    const notes = [
      "Drafted. Check the fields marked in orange.",
      d.severityReason ? `Severity: ${d.severityReason}` : "",
      d.imagesIgnored ? "The AI couldn't read the screenshot this time." : "",
      d.evidenceSuggestion ? `Worth adding: ${d.evidenceSuggestion}` : "",
      d.creditsCharged ? `Used ${d.creditsCharged} AI tokens.` : "",
    ].filter(Boolean);
    aiStatus.className = "small";
    clear(aiStatus, notes.map((n) => h("div", {}, n)));

    questions = d.followUpQuestions.map((question) => ({ question, input: h("input", { type: "text", maxlength: 1000, placeholder: "Your answer (optional)" }) }));
    followUps.classList.toggle("hidden", !questions.length);
    clear(
      followUps,
      questions.length ? h("strong", { class: "small" }, "The AI would like to know") : null,
      questions.map((q) => h("label", { class: "field" }, h("span", { class: "hint" }, q.question), q.input)),
      questions.length ? h("span", { class: "muted small" }, "Answer what you can, then Draft again.") : null
    );
    void checkSimilar();
  }

  // Similar tickets
  const similarBox = h("div", { class: "similar" });
  let similarTimer: ReturnType<typeof setTimeout> | undefined;
  let similarSeq = 0;
  const { appUrl } = await endpoints();
  async function checkSimilar(): Promise<void> {
    const seq = ++similarSeq;
    const text = title.value.trim();
    if (!project.value || text.length < 8) return clear(similarBox);
    let matches: SimilarTicket[];
    try {
      matches = await client.similarTickets(project.value, text);
    } catch {
      return;
    }
    if (seq !== similarSeq) return;
    clear(
      similarBox,
      matches.length ? h("span", { class: "small muted" }, "Already reported? These look similar:") : null,
      matches.slice(0, 5).map((m) =>
        h(
          "a",
          { class: "small", onclick: () => openTab(`${appUrl}${similarPath(m)}`), title: "Open in ServiceDesk4u" },
          h("span", { class: "badge" }, m.referenceCode),
          h("span", { class: "ellipsis grow" }, m.title),
          h("span", { class: "muted" }, m.status.replace(/_/g, " ")),
          m.occurrenceCount > 1 ? h("span", { class: "badge warn" }, `${m.occurrenceCount}×`) : null
        )
      )
    );
  }
  title.addEventListener("input", () => {
    clearTimeout(similarTimer);
    similarTimer = setTimeout(() => void checkSimilar(), 600);
  });
  project.addEventListener("change", () => void checkSimilar());

  // Attachments
  const includeShot = h("input", { type: "checkbox", checked: true });
  const includeLog = h("input", { type: "checkbox", checked: hasLog(capture) });
  const counts = logCounts(capture);
  const logPreview = h("details", {}, h("summary", { class: "small" }, "See exactly what's in it"), h("pre", { class: "log" }, logText(capture)));
  const attachBox = h(
    "div",
    { class: "attach" },
    h("strong", { class: "small" }, "Attach"),
    h("label", {}, includeShot, h("span", {}, "Screenshot, with your markings", h("div", { class: "muted small" }, "Leave it out if it shows anything private you haven't hidden."))),
    hasLog(capture)
      ? h(
          "label",
          {},
          includeLog,
          h(
            "span",
            { class: "grow" },
            `Browser log: ${counts.errors} error${counts.errors === 1 ? "" : "s"}, ${counts.failedRequests} failed request${counts.failedRequests === 1 ? "" : "s"}, ${counts.steps} step${counts.steps === 1 ? "" : "s"}`,
            logPreview
          )
        )
      : h(
          "div",
          { class: "muted small" },
          capture.recording
            ? "Nothing was recorded on this page yet."
            : "No browser log: recording is off for this site. Turn it on from the toolbar icon to attach console errors and failed requests next time."
        )
  );

  // Submit
  const error = h("div", { class: "notice bad hidden", role: "alert" });
  const submit = h("button", { class: "primary block" }, "Create bug");
  function showError(text: string): void {
    error.textContent = text;
    error.classList.remove("hidden");
    error.scrollIntoView({ block: "nearest" });
  }

  submit.addEventListener("click", async () => {
    error.classList.add("hidden");
    if (!project.value) return showError("Choose a project.");
    if (!title.value.trim()) return showError("Give the bug a title.");
    const desc = description.value.trim() || rough.value.trim() || actual.value.trim();
    if (!desc) return showError("Add a description (or say what went wrong at the top).");

    submit.disabled = true;
    submit.textContent = "Creating the bug…";
    const footer = [
      g ? `Found while testing the guide "${g.guideTitle}", step "${g.checkTitle}".` : "",
      capture.url ? `Page: ${pageAddress(capture.url)}` : "",
      "Reported with the ServiceDesk4u Chrome extension.",
    ].filter(Boolean);
    try {
      const bug = await client.createBug({
        projectId: project.value,
        title: title.value.trim().slice(0, 200),
        description: `${desc}\n\n${footer.join("\n")}`.slice(0, 3000),
        stepsToReproduce: stepLines(steps.value),
        expectedBehavior: expected.value.trim() || undefined,
        actualBehavior: actual.value.trim() || undefined,
        environment: environment.value.trim().slice(0, 255) || undefined,
        severity: severity.value as (typeof BUG_SEVERITIES)[number],
        priority: priority.value as (typeof BUG_PRIORITIES)[number],
      });
      submitted = true;
      if (host) await chrome.storage.local.set({ [`projectFor:${host}`]: project.value });

      const warnings: string[] = [];
      submit.textContent = "Uploading attachments…";
      const files: { name: string; blob: Blob }[] = [];
      if (annotator && includeShot.checked) files.push({ name: "screenshot.png", blob: await screenshotFile(annotator) });
      if (includeLog.checked && hasLog(capture)) files.push({ name: "browser-log.txt", blob: new Blob([logText(capture)], { type: "text/plain" }) });
      if (files.length) {
        try {
          await client.uploadBugAttachments(bug.id, files);
        } catch (e) {
          warnings.push(`The bug was created, but the attachments didn't upload: ${errorText(e)}`);
        }
      }
      if (g) {
        try {
          await client.linkCheck(g.guideId, g.checkId, bug.id);
          await chrome.storage.session.set({ [GUIDE_CHANGED_KEY]: { guideId: g.guideId, at: Date.now() } });
        } catch (e) {
          warnings.push(`Couldn't link the bug to the guide step: ${errorText(e)}`);
        }
      }
      if (captureId) await chrome.storage.session.remove(`capture:${captureId}`);
      showDone(right, bug.referenceCode, `${appUrl}${bugPath(bug.projectId, bug.id)}`, warnings);
    } catch (e) {
      submit.disabled = false;
      submit.textContent = "Create bug";
      showError(errorText(e));
    }
  });

  clear(
    right,
    g ? h("div", { class: "guide-ctx small" }, h("div", { class: "muted" }, `From the guide "${g.guideTitle}"`), h("strong", {}, g.checkTitle), h("div", {}, g.note)) : null,
    h("label", { class: "field" }, "Project", project),
    h("div", { class: "ai-box" }, h("label", { class: "field" }, "What went wrong?", rough), h("div", { class: "row" }, draftButton, h("span", { class: "muted small" }, "Uses the screenshot and the browser log.")), aiStatus, followUps),
    labels.title,
    similarBox,
    labels.description,
    labels.stepsToReproduce,
    h("div", { class: "two" }, labels.expectedBehavior, labels.actualBehavior),
    labels.environment,
    h("div", { class: "two" }, labels.severity, labels.priority),
    attachBox,
    error,
    submit
  );
  if (!annotator) includeShot.closest("label")?.classList.add("hidden");
  // A screenshot added after the form was built (pasted, uploaded, retaken).
  const shotObserver = new MutationObserver(() => includeShot.closest("label")?.classList.toggle("hidden", !annotator));
  shotObserver.observe($("#shot"), { childList: true });
  if (title.value) void checkSimilar();
  (g ? title : rough).focus();
}

function showDone(right: HTMLElement, code: string, url: string, warnings: string[]): void {
  clear(
    right,
    h(
      "div",
      { class: "done" },
      h("div", { class: "big" }, "✅"),
      h("h2", {}, `${code} created`),
      warnings.map((w) => h("div", { class: "notice warn" }, w)),
      h("div", { class: "row" }, h("button", { class: "primary", onclick: () => openTab(url) }, "Open in ServiceDesk4u"), h("button", { onclick: closeThisTab }, "Close"))
    )
  );
}

function closeThisTab(): void {
  chrome.tabs.getCurrent((tab) => {
    if (tab?.id !== undefined) void chrome.tabs.remove(tab.id);
  });
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function stepLines(text: string): string[] {
  return text
    .split("\n")
    .map((l) => l.replace(/^\s*(\d+[.)]|[-*•])\s*/, "").trim())
    .filter(Boolean)
    .slice(0, 30)
    .map((l) => (l.length > 500 ? `${l.slice(0, 499)}…` : l));
}

function trimmed<T extends Record<string, string | string[]>>(form: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(form) as [keyof T, string | string[]][]) {
    if (Array.isArray(v) ? v.length : v.trim()) out[k] = (Array.isArray(v) ? v : v.trim()) as T[keyof T];
  }
  return out;
}

// A JPEG small enough for the AI request (the API takes ≤450 000 base64
// characters per image, inside a 1 MB body).
async function aiImage(a: Annotator): Promise<{ mimeType: "image/jpeg"; data: string }> {
  for (const [width, quality] of [
    [1400, 0.72],
    [1100, 0.62],
    [800, 0.55],
    [600, 0.5],
  ] as const) {
    const data = (await blobToDataUrl(await a.toBlob("image/jpeg", quality, width))).split(",")[1] ?? "";
    if (data.length <= 440_000) return { mimeType: "image/jpeg", data };
  }
  throw new Error("The screenshot is too detailed to send to the AI. Untick it, or crop by uploading a smaller image.");
}

// PNG unless that's over the 10 MB upload limit.
async function screenshotFile(a: Annotator): Promise<Blob> {
  const png = await a.toBlob("image/png");
  return png.size < 9_500_000 ? png : a.toBlob("image/jpeg", 0.9);
}

function similarPath(m: SimilarTicket): string {
  if (m.type === "bug") return `/projects/${m.projectId}/bugs/${m.id}`;
  if (m.type === "feature_request") return `/projects/${m.projectId}/feature-requests/${m.id}`;
  return `/all-feedback?q=${encodeURIComponent(m.referenceCode)}`;
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}
