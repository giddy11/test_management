// src/report/report.ts
// report.html#<captureId>: the tester marks up the screenshot and writes the
// bug, with the AI's draft if they want it, a check for similar tickets, and
// the browser log and session replay attached. A visual bug: the AI is told
// the page, the viewport and what was marked on the screenshot, and drafts the
// evidence and where a developer could start looking. Creates the bug in
// ServiceDesk4u, uploads the attachments, and links it to the guide step or
// test case it came from. In evidence mode (a fix that didn't work) it adds
// the new capture to the existing bug instead.
import { BROWSER } from "../shared/browser";
import { ApiError, Client, errorText, getClient, onAuthChanged } from "../shared/api";
import { $, clear, h, openTab } from "../shared/dom";
import { deleteCapture, getCapture } from "../shared/captureStore";
import { send } from "../shared/messages";
import { requestScreenshotAccess } from "../shared/recordEverywhere";
import { endpoints } from "../shared/settings";
import { signInForm } from "../shared/signin";
import { confirmSite, siteWarning } from "../shared/projectPlaces";
import { bugsOnPage, PICK_REASON, sitePick } from "../shared/siteProject";
import { BUG_PRIORITIES, BUG_SEVERITIES, type BugDraft, type BugDraftField, type Capture, type Project, type SimilarTicket, type VisualBugContext } from "../shared/types";
import { GUIDE_CHANGED_KEY, bugPath } from "../shared/work";
import { Annotator, COLORS, blobToDataUrl, loadImage, screenshotByScreenShare, type Tool } from "./annotate";
import { attachBlock, type AttachBlock } from "./attachments";
import { showDone } from "./done";
import { buildEvidenceForm } from "./evidence";
import { browserLogForAi, environmentLine, logSummaryForAi, pageAddress, recordedSteps } from "./logText";
import { buildGuestForm } from "./guest";
import { reportAgentPrompt, reportPromptKinds } from "./agentPrompt";
import { PROMPT_KINDS, type PromptKind } from "../../../client/src/lib/agentPrompt";
import { VSCODE_MESSAGES, openPromptInVsCode } from "../shared/agentPromptLink";
import { mapCaptureFrames } from "../shared/frameResolver";
import { type GuestReportType, guestMode, setGuestMode } from "../shared/guest";

const captureId = location.hash.slice(1);
// report.html?type=feature_request: a customer's idea or complaint, opened
// without a capture from the popup or the side panel.
const query = new URLSearchParams(location.search);
const guestType: GuestReportType = ((t) => (t === "feature_request" || t === "complaint" ? t : "bug"))(query.get("type"));
// ...and the page they were on, to find the product (&page=<address>).
const guestPage = /^https?:/i.test(query.get("page") ?? "") ? (query.get("page") as string) : "";
let capture: Capture;
let annotator: Annotator | null = null;
// The screenshot is the capture's own (not uploaded, pasted or picked), so its
// pixels line up with the page's viewport.
let shotFromPage = false;
let signedIn: boolean | null = null;
let submitted = false;
let dirty = false;
let attach: AttachBlock | null = null;

void init();

async function init(): Promise<void> {
  const { environment, apiUrl } = await endpoints();
  $("#env").classList.toggle("hidden", environment !== "test");
  $("#env").title = apiUrl;

  const stored = captureId ? await getCapture(captureId).catch(() => undefined) : undefined;
  capture = stored ?? blankCapture(Boolean(captureId));
  // Start reading the site's source maps now, so the log is ready by the time the bug is sent.
  void mapCaptureFrames(capture);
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

function blankCapture(expired: boolean): Capture {
  return {
    id: "",
    createdAt: Date.now(),
    tabId: null,
    url: expired ? "" : guestPage,
    title: "",
    screenshot: null,
    screenshotError: expired ? `This capture has expired (${BROWSER} was restarted or newer captures replaced it).` : null,
    browser: "",
    page: null,
    log: { console: [], network: [], steps: [] },
    recording: false,
    guide: null,
    run: null,
    evidenceFor: null,
    selectionText: null,
    fullPage: false,
    replay: null,
    replayInfo: null,
  };
}

// ── Screenshot ───────────────────────────────────────────────────────────────

async function setScreenshot(dataUrl: string | null): Promise<void> {
  shotFromPage = Boolean(dataUrl) && dataUrl === capture.screenshot;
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
        capture.tabId !== null && capture.id
          ? h("div", { class: "row wrap" }, h("button", { class: "primary", onclick: () => void retakeFromPage(false) }, "📷 Capture the page"), h("button", { onclick: () => void retakeFromPage(true) }, "📜 Whole page"))
          : null,
        h("div", { class: "row wrap" }, h("button", { onclick: takeAnother }, "Pick a tab or window"), h("button", { onclick: () => upload.click() }, "Upload an image")),
        h("span", { class: "muted small" }, "Or paste one with Ctrl+V."),
        upload
      )
    );
    hint.textContent = "Tip: press Alt+Shift+B on the page you're testing to capture it with a screenshot straight away.";
    attach?.setHasScreenshot(false);
    return;
  }

  const image = await loadImage(dataUrl);
  annotator = new Annotator(wrap, image);
  annotator.onChange = () => (dirty = true);
  attach?.setHasScreenshot(true);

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
    capture.tabId !== null && capture.id ? h("button", { class: "small", onclick: () => void retakeFromPage(false), title: "Take the screenshot again from the page" }, "📷 Retake") : null,
    capture.tabId !== null && capture.id ? h("button", { class: "small", onclick: () => void retakeFromPage(true), title: "Scroll through the page and capture all of it" }, "📜 Whole page") : null,
    h("button", { class: "small", onclick: takeAnother, title: "Pick a tab or window to capture" }, "Pick…"),
    h("button", { class: "small", onclick: () => upload.click() }, "Upload"),
    upload
  );
  hint.textContent = "Drag on the screenshot to mark it up. Use Hide over anything private before you send it.";
}

// Takes the screenshot again from the tab the capture came from. Chrome may
// refuse (its activeTab grant ended when the page navigated, or the capture
// started in the side panel); then the tester can switch on "all sites"
// access once, which Settings can also do, and it works from then on.
async function retakeFromPage(fullPage: boolean): Promise<void> {
  const hint = $("#shot-hint");
  hint.replaceChildren(fullPage ? "Capturing the whole page. It scrolls by itself; leave it a moment…" : "Capturing…");
  const reply = await send({ type: "capture:retake", captureId: capture.id, fullPage });
  if (reply.ok) {
    Object.assign(capture, (await getCapture(capture.id)) ?? {});
    await setScreenshot(capture.screenshot);
    if (reply.note) hint.replaceChildren(reply.note);
    dirty = true;
    return;
  }
  if (reply.needsPermission) {
    hint.replaceChildren(
      h(
        "div",
        { class: "notice warn" },
        `${BROWSER} needs your OK for the extension to take screenshots without you clicking its icon first. `,
        h(
          "button",
          {
            class: "small",
            onclick: async () => {
              if (await requestScreenshotAccess()) void retakeFromPage(fullPage);
            },
          },
          "Allow screenshots on any site"
        ),
        h("div", { class: "small", style: "margin-top:4px" }, "Recording still only happens on the sites you turn it on for. You can take this back in Settings.")
      )
    );
    return;
  }
  hint.replaceChildren(h("span", { class: "notice bad" }, reply.error));
}

function friendlyScreenshotError(error: string): string {
  if (/activeTab|all_urls|permission/i.test(error)) return `${BROWSER} only lets the extension screenshot a page right after you click its icon, use the shortcut or right-click the page.`;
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
    // Signed out: a customer of one of the products, reporting without an
    // account (report/guest.ts); team members sign in. Adding evidence to an
    // existing bug is the team's.
    if (!capture.evidenceFor && (await guestMode()) === "customer") {
      document.title = "Tell the team · ServiceDesk4u";
      await buildGuestForm(right, {
        capture,
        annotator: () => annotator,
        type: guestType,
        onDirty: () => (dirty = true),
        onSent: () => {
          submitted = true;
          if (captureId) void deleteCapture(captureId).catch(() => undefined);
        },
        onTeamSignIn: () => void renderRight(),
      });
      return;
    }
    clear(
      right,
      await signInForm(() => void renderRight()),
      capture.evidenceFor
        ? null
        : h(
            "p",
            { class: "muted small" },
            "Not on the team? ",
            h("a", { onclick: async () => (await setGuestMode("customer"), void renderRight()) }, "Report without an account")
          )
    );
    return;
  }
  if (capture.evidenceFor) {
    attach = attachBlock(capture, () => (dirty = true));
    attach.setHasScreenshot(Boolean(annotator));
    buildEvidenceForm(right, client, capture, attach, () => annotator, () => {
      submitted = true;
    });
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
  const r = capture.run;
  const host = capture.url ? safeHost(capture.url) : "";
  // Picked for you: a project listing this site, the one you last used here, or where its bugs go.
  const pick = await sitePick(capture.url);
  const remembered = pick?.projectId;
  const fromSession = capture.sessionNote?.projectId && projects.some((p) => p.id === capture.sessionNote!.projectId) ? capture.sessionNote.projectId : null;
  const initialProject = g?.projectId ?? r?.projectId ?? fromSession ?? (projects.some((p) => p.id === remembered) ? remembered : projects.length === 1 ? projects[0]!.id : "");

  // Fields
  const project = h("select", { disabled: Boolean(g || r) }, h("option", { value: "" }, "Choose a project…"), projects.map((p) => h("option", { value: p.id }, p.name)));
  project.value = initialProject ?? "";
  if (pick && project.value === pick.projectId && !g && !r && !fromSession) project.title = PICK_REASON[pick.reason];
  // A project that lists other websites than this page's: say so as it's picked.
  const siteNote = h("div");
  const checkSite = () => {
    const w = siteWarning(projects.find((p) => p.id === project.value), capture.url ?? undefined);
    clear(siteNote, w ? h("div", { class: "notice warn small" }, `⚠ ${w}`) : null);
  };
  checkSite();
  project.addEventListener("change", checkSite);
  const rough = h("textarea", { rows: 3, maxlength: 3000, placeholder: "In your own words: what did you do, and what went wrong?" });
  if (capture.sessionNote) rough.value = `${capture.sessionNote.text.slice(0, 2900)}\n`;
  else if (capture.selectionText) rough.value = `Text on the page: "${capture.selectionText}"\n`;
  const title = h("input", { type: "text", maxlength: 200, placeholder: "What's broken, in one line", value: g ? `${g.checkTitle}: ${g.note}`.slice(0, 200) : r ? `${r.caseTitle}: ${r.actualResult || "fails"}`.slice(0, 200) : "" });
  const description = h("textarea", { rows: 4, maxlength: 2600, placeholder: "What happened, and anything that helps someone find it" });
  const steps = h("textarea", { rows: 6, placeholder: "One step per line" });
  steps.value = (g ? g.items.map((i) => i.action) : r?.steps.length ? r.steps : recordedSteps(capture)).join("\n");
  const expected = h("textarea", { rows: 2, maxlength: 2000, placeholder: "What should have happened" });
  expected.value = g ? g.items.filter((i) => i.expected).map((i) => i.expected!).join("\n").slice(0, 2000) : (r?.expected ?? "").slice(0, 2000);
  const actual = h("textarea", { rows: 2, maxlength: 2000, placeholder: "What happened instead" });
  actual.value = g?.note ?? r?.actualResult ?? "";
  const environment = h("input", { type: "text", maxlength: 255, value: capture.url ? environmentLine(capture) : "" });
  // A visual bug's evidence and where to start looking: drafted by the AI, one per line.
  const evidence = h("textarea", { rows: 2, maxlength: 1200, placeholder: "What the screenshot and the log show, one per line" });
  const investigation = h("textarea", { rows: 3, maxlength: 1200, placeholder: "Where a developer could start: layout, CSS, breakpoints, a failed request…" });
  const severity = h("select", {}, BUG_SEVERITIES.map((s) => h("option", { value: s }, s)));
  severity.value = "Minor";
  const priority = h("select", {}, BUG_PRIORITIES.map((p) => h("option", { value: p }, p)));
  priority.value = "Medium";

  const labels: Record<BugDraftField, HTMLLabelElement> = {
    title: h("label", { class: "field" }, "Title", title),
    description: h("label", { class: "field" }, "Description", description),
    stepsToReproduce: h("label", { class: "field" }, "Steps to reproduce", h("span", { class: "hint" }, g ? "From the guide step. Edit freely." : r?.steps.length ? "From the test case. Edit freely." : capture.log.steps.length ? "From the clicks the extension recorded. Edit freely." : "One per line."), steps),
    expectedBehavior: h("label", { class: "field" }, "Expected", expected),
    actualBehavior: h("label", { class: "field" }, "Actual", actual),
    environment: h("label", { class: "field" }, "Environment", environment),
    severity: h("label", { class: "field" }, "Severity", severity),
    priority: h("label", { class: "field" }, "Priority", priority),
  };
  const evidenceLabel = h("label", { class: "field" }, "Evidence", evidence);
  const investigationLabel = h(
    "label",
    { class: "field" },
    "Suggested investigation",
    h("span", { class: "hint" }, "From what the screenshot and the log show; the AI hasn't seen the code. Edit freely."),
    investigation
  );
  for (const label of [...Object.values(labels), evidenceLabel, investigationLabel]) {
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
    const roughText = [rough.value.trim(), g ? `Found while testing "${g.guideTitle}", step "${g.checkTitle}". The tester noted: ${g.note}` : "", browserLogForAi(capture)]
      .filter(Boolean)
      .join("\n\n")
      .slice(0, 3000);
    const images = annotator && attach?.wantsScreenshot() ? [await aiImage(annotator)] : [];
    const form = trimmed({
      title: title.value,
      description: description.value,
      stepsToReproduce: stepLines(steps.value),
      expectedBehavior: expected.value,
      actualBehavior: actual.value,
      environment: environment.value,
    });
    // "Nothing failed" alone is not something to write a bug from.
    const somethingSaid = Boolean(rough.value.trim() || g || logSummaryForAi(capture));
    if (!somethingSaid && !images.length && !form.title && !form.description) return showError("Describe the problem first, in a sentence or two.");
    const answers = questions.filter((q) => q.input.value.trim()).map((q) => ({ question: q.question.slice(0, 300), answer: q.input.value.trim().slice(0, 1000) }));

    draftButton.disabled = true;
    draftButton.textContent = "Drafting…";
    aiStatus.className = "small muted";
    aiStatus.textContent = "The AI is writing the report. This takes a few seconds.";
    try {
      const visual = visualContext(images.length > 0);
      const draft = await client.draftBug({
        projectId: project.value,
        roughDescription: roughText || undefined,
        form,
        answers: answers.length ? answers : undefined,
        images: images.length ? images : undefined,
        ...(visual ? { visual } : {}),
      });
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
    const found = d.visualReport?.evidence ?? d.evidence ?? [];
    if (found.length) evidence.value = found.join("\n");
    const leads = d.visualReport?.suggestedInvestigation ?? d.suggestedInvestigation ?? [];
    if (leads.length) investigation.value = leads.join("\n");
    [...Object.values(labels), evidenceLabel, investigationLabel].forEach((l) => l.classList.remove("ai-check"));
    for (const f of d.needsConfirmation) labels[f]?.classList.add("ai-check");
    // Where to look is always the AI's suggestion.
    if (leads.length) investigationLabel.classList.add("ai-check");
    dirty = true;

    const notes = [
      "Drafted. Check the fields marked in orange.",
      d.severityReason ? `Severity: ${d.severityReason}` : "",
      d.imagesIgnored ? "The AI couldn't read the screenshot this time." : "",
      d.evidenceSuggestion ? `Worth adding: ${d.evidenceSuggestion}` : "",
      d.creditsCharged ? `Used ${d.creditsCharged} AI token${d.creditsCharged === 1 ? "" : "s"}.` : "",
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

  // Prompt Studio: a prompt for the developer's coding agent, from this form and
  // the capture. Built when a button is pressed, so it has the latest edits.
  const promptKind = h(
    "select",
    { class: "small", title: "What the coding agent should do" },
    reportPromptKinds(capture).map((k) => h("option", { value: k }, `${PROMPT_KINDS[k].icon} ${PROMPT_KINDS[k].label}`))
  );
  const promptNote = h("span", { class: "muted small", role: "status" });
  let promptNoteTimer: ReturnType<typeof setTimeout> | undefined;
  const sayPrompt = (text: string) => {
    promptNote.textContent = text;
    clearTimeout(promptNoteTimer);
    promptNoteTimer = setTimeout(() => (promptNote.textContent = ""), 2500);
  };
  const promptNow = () =>
    reportAgentPrompt(promptKind.value as PromptKind, capture, {
      title: title.value,
      description: description.value,
      rough: rough.value,
      steps: stepLines(steps.value),
      expected: expected.value,
      actual: actual.value,
      evidence: stepLines(evidence.value),
      investigation: stepLines(investigation.value),
    });
  const copyPrompt = h("button", { class: "small", title: "A ready prompt with the evidence, expected and actual behaviour and testing requirements, for Claude Code, Cursor, Copilot…" }, "🤖 Copy agent prompt");
  copyPrompt.addEventListener("click", () =>
    navigator.clipboard.writeText(promptNow()).then(
      () => sayPrompt("Agent prompt copied"),
      () => sayPrompt("The browser blocked the clipboard")
    )
  );
  const vscodePrompt = h("button", { class: "small", title: "Needs the ServiceDesk4u VS Code extension: it opens the prompt and can send it to the editor's chat" }, "Open in VS Code");
  vscodePrompt.addEventListener("click", () => void openPromptInVsCode(promptNow(), promptKind.value as PromptKind).then((done) => sayPrompt(VSCODE_MESSAGES[done])));
  const promptBox = h(
    "div",
    { class: "field agent-prompt" },
    "Agent prompt",
    h("span", { class: "hint" }, "For a developer's coding agent: this report, the page, its size and the browser log (already redacted). Nothing is sent anywhere."),
    h("div", { class: "row wrap" }, promptKind, copyPrompt, vscodePrompt, promptNote)
  );

  // Open bugs already reported on this page (page awareness).
  const onPageBox = h("div", { class: "similar" });
  let onPageSeq = 0;
  async function checkOnPage(): Promise<void> {
    const seq = ++onPageSeq;
    if (!project.value || !capture.url) return clear(onPageBox);
    const items = await bugsOnPage(client, project.value, capture.url).catch(() => []);
    if (seq !== onPageSeq) return;
    clear(
      onPageBox,
      items.length ? h("span", { class: "small muted" }, `Already open on this page (${items.length}${items.length === 20 ? "+" : ""}): is it one of these?`) : null,
      items.slice(0, 5).map((m) =>
        h("a", { class: "small", onclick: () => openTab(`${appUrl}/projects/${m.projectId}/bugs/${m.id}`), title: "Open in ServiceDesk4u" }, h("span", { class: "badge" }, m.referenceCode), h("span", { class: "ellipsis grow" }, m.title), h("span", { class: "muted" }, m.status))
      )
    );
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
  project.addEventListener("change", () => {
    void checkSimilar();
    void checkOnPage();
  });
  void checkOnPage();

  // Attachments
  attach = attachBlock(capture, () => (dirty = true));
  attach.setHasScreenshot(Boolean(annotator));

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
    if (!confirmSite(projects.find((p) => p.id === project.value), capture.url ?? undefined)) return;
    if (attach?.recording()) return showError("Stop the screen recording first, so it can go with the bug.");
    const desc = description.value.trim() || rough.value.trim() || actual.value.trim();
    if (!desc) return showError("Add a description (or say what went wrong at the top).");

    submit.disabled = true;
    submit.textContent = "Creating the bug…";
    const footer = [
      g ? `Found while testing the guide "${g.guideTitle}", step "${g.checkTitle}".` : "",
      r ? `Found in the test run "${r.runName}", test case "${r.caseTitle}".` : "",
      capture.url ? `Page: ${pageAddress(capture.url)}` : "",
      capture.url && capture.page ? `Viewport: ${capture.page.viewport.width} × ${capture.page.viewport.height}` : "",
      `Reported with the ServiceDesk4u ${BROWSER} extension.`,
    ].filter(Boolean);
    const sections = [listSection("Evidence", evidence.value), listSection("Suggested investigation", investigation.value)].filter(Boolean);
    try {
      const bug = await client.createBug({
        projectId: project.value,
        title: title.value.trim().slice(0, 200),
        description: composeDescription(desc, sections, footer),
        stepsToReproduce: stepLines(steps.value),
        expectedBehavior: expected.value.trim() || undefined,
        actualBehavior: actual.value.trim() || undefined,
        environment: environment.value.trim().slice(0, 255) || undefined,
        severity: severity.value as (typeof BUG_SEVERITIES)[number],
        priority: priority.value as (typeof BUG_PRIORITIES)[number],
        testCaseId: r?.testCaseId,
        testRunId: r?.runId,
      });
      submitted = true;
      if (host) await chrome.storage.local.set({ [`projectFor:${host}`]: project.value });

      const warnings: string[] = [];
      submit.textContent = "Uploading attachments…";
      const { files, skipped } = await attach!.files(annotator);
      warnings.push(...skipped);
      if (files.length) {
        try {
          const up = await client.uploadBugAttachments(bug.id, files);
          if (up.videoError) warnings.push(`The screen recording didn't upload: ${up.videoError}`);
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
      attach?.stop();
      if (captureId) await deleteCapture(captureId).catch(() => undefined);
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
    r ? h("div", { class: "guide-ctx small" }, h("div", { class: "muted" }, `From the test run "${r.runName}"`), h("strong", {}, r.caseTitle), r.actualResult ? h("div", {}, r.actualResult) : null) : null,
    h("label", { class: "field" }, "Project", project),
    siteNote,
    onPageBox,
    h("div", { class: "ai-box" }, h("label", { class: "field" }, "What went wrong?", rough), h("div", { class: "row" }, draftButton, h("span", { class: "muted small" }, "Uses the screenshot, what you marked on it, the page's size and the browser log.")), aiStatus, followUps),
    labels.title,
    similarBox,
    labels.description,
    labels.stepsToReproduce,
    h("div", { class: "two" }, labels.expectedBehavior, labels.actualBehavior),
    evidenceLabel,
    investigationLabel,
    promptBox,
    labels.environment,
    h("div", { class: "two" }, labels.severity, labels.priority),
    attach.element,
    error,
    submit
  );
  if (title.value) void checkSimilar();
  (g ? title : rough).focus();
}

// ── Helpers ──────────────────────────────────────────────────────────────────

// The page, its viewport and what's marked on the screenshot, for the AI's
// draft. Marks go only with the screenshot itself, and only when it's the
// page's own capture: then its pixels map to the page's CSS pixels.
function visualContext(withScreenshot: boolean): VisualBugContext | undefined {
  if (!capture.page || !/^https?:/i.test(capture.url)) return undefined;
  const { viewport, devicePixelRatio } = capture.page;
  if (!(viewport.width >= 1 && viewport.height >= 1)) return undefined;
  const scale = withScreenshot && shotFromPage && annotator ? viewport.width / annotator.canvas.width : 0;
  const round = (n: number | undefined) => (n === undefined ? undefined : Math.round(n * scale));
  const marks = scale
    ? annotator!
        .marks()
        .slice(0, 20)
        .map((m) => ({ kind: m.kind, x: round(m.x)!, y: round(m.y)!, width: round(m.width), height: round(m.height), text: m.text?.slice(0, 200) }))
    : undefined;
  return {
    page: pageAddress(capture.url).slice(0, 500),
    viewport: { width: Math.round(viewport.width), height: Math.round(viewport.height) },
    ...(devicePixelRatio > 0 && devicePixelRatio <= 10 ? { devicePixelRatio } : {}),
    fullPage: capture.fullPage,
    ...(marks ? { marks } : {}),
  };
}

// "Evidence:\n- …" from one item per line; nothing when it's empty.
function listSection(title: string, text: string): string {
  const items = stepLines(text);
  return items.length ? `${title}:\n${items.map((i) => `- ${i}`).join("\n")}` : "";
}

// The bug's description: the tester's text, the evidence and investigation,
// then where it came from. The sections give way first to the 3,000 limit.
function composeDescription(desc: string, sections: string[], footer: string[]): string {
  const tail = footer.join("\n");
  let middle = sections.join("\n\n");
  const room = 3000 - desc.length - tail.length - (middle ? 4 : 2);
  if (middle.length > room) middle = room > 40 ? `${middle.slice(0, room - 1)}…` : "";
  return [desc, middle, tail].filter(Boolean).join("\n\n").slice(0, 3000);
}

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
