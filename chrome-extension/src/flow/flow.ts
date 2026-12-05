// src/flow/flow.ts
// flow.html#<flow id>: a recorded flow. On the left the steps, which you can
// reword, change the typed values of, reorder, delete, and add checks to. On
// the right: save it as a test case in a suite (AI can write it up), or copy
// it as a Cypress or Playwright test. Edits are kept with the flow.
import { type Client, errorText, getClient, onAuthChanged } from "../shared/api";
import { getItem, putItem } from "../shared/captureStore";
import { $, clear, h, openTab } from "../shared/dom";
import { endpoints } from "../shared/settings";
import { signInForm } from "../shared/signin";
import { setSiteProject } from "../shared/siteProject";
import { type CaseForm, casePath, caseForm, suitePicker } from "../shared/testCases";
import type { Flow, FlowAction, FlowActionKind } from "../shared/types";
import { exportFlow, fileNameFor, type Framework } from "./exporters";

const ICON: Record<FlowActionKind, string> = { navigate: "🌐", click: "👆", fill: "⌨️", select: "🔽", check: "☑️", uncheck: "⬜", press: "↵", expectText: "✅", expectUrl: "✅" };
const CHECKS = new Set<FlowActionKind>(["expectText", "expectUrl"]);
const MAX_STEPS = 150;

let flow: Flow;
let form: CaseForm | null = null;
let stepsEdited = false; // the test case's steps were changed by hand (or by AI)
let view: "case" | Framework = "case";
const listeners: (() => void)[] = [];
const changed = () => listeners.forEach((fn) => fn());

void start();

async function start(): Promise<void> {
  const { environment, apiUrl } = await endpoints();
  $("#env").classList.toggle("hidden", environment !== "test");
  $("#env").title = apiUrl;
  const found = await getItem<Flow>("flows", location.hash.slice(1)).catch(() => undefined);
  if (!found) {
    clear($("#left"), h("div", { class: "notice bad" }, "This flow has expired (the newest 20 are kept). Record it again from the side panel."));
    $("#right").remove();
    return;
  }
  flow = found;
  $("#page").textContent = flow.startUrl;
  document.title = `Flow: ${flow.title || flow.startUrl} · ServiceDesk4u`;
  renderSteps();
  renderRight();
}

// ── Steps ────────────────────────────────────────────────────────────────────

let saveTimer: ReturnType<typeof setTimeout> | undefined;
function persist(): void {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void putItem("flows", flow).catch(() => undefined), 400);
  changed();
}

function renderSteps(): void {
  const left = $("#left");
  const list = h("div", { class: "steps" });
  const paint = () => clear(list, flow.actions.map((a, i) => stepRow(a, i, paint)));
  paint();

  const checkText = h("input", { type: "text", placeholder: "Text the page should show, e.g. Welcome back", maxlength: 200 });
  const add = (kind: "expectText" | "expectUrl") => {
    const value = kind === "expectText" ? checkText.value.trim() : pathOf(flow.actions.at(-1)?.url ?? flow.startUrl);
    if (!value || flow.actions.length >= MAX_STEPS) return;
    flow.actions.push({ id: crypto.randomUUID(), t: Date.now(), kind, text: kind === "expectText" ? `Check the page shows "${value}"` : `Check the address is ${value}`, target: null, value, url: flow.actions.at(-1)?.url ?? flow.startUrl });
    persist();
    renderSteps();
  };
  checkText.addEventListener("keydown", (e) => e.key === "Enter" && add("expectText"));

  const checks = flow.actions.filter((a) => CHECKS.has(a.kind)).length;
  clear(
    left,
    h("div", { class: "row between" }, h("h2", {}, `${flow.title || "Recorded flow"}`), h("span", { class: "muted small" }, new Date(flow.createdAt).toLocaleString())),
    h("p", { class: "muted small", style: "margin:0" }, `${flow.actions.length} steps recorded. Reword them, fix typed values, drag the order with ↑ ↓, and add checks: a test without checks only proves nothing crashed.`),
    checks ? null : h("div", { class: "notice warn" }, "No checks yet. Add what the page should show at the end (or Shift+Alt+click text while recording)."),
    list,
    h("div", { class: "row" }, checkText, h("button", { onclick: () => add("expectText") }, "+ Check text"), h("button", { onclick: () => add("expectUrl"), title: "Check the address at the end of the flow" }, "+ Check address"))
  );
}

function stepRow(a: FlowAction, i: number, repaint: () => void): HTMLElement {
  const text = h("input", { type: "text", value: a.text, maxlength: 300, "aria-label": `Step ${i + 1}` });
  text.addEventListener("input", () => {
    a.text = text.value;
    persist();
  });
  let valueBox: HTMLElement | null = null;
  if (a.kind === "fill" && a.secret) {
    valueBox = h("span", { class: "muted small" }, "🔒 Password: not recorded. The exported tests read it from PASSWORD in the environment.");
  } else if (a.kind === "fill" || a.kind === "select" || CHECKS.has(a.kind)) {
    const input = h("input", { type: "text", value: a.value ?? "", maxlength: 500, placeholder: a.kind === "fill" ? "Text to type" : "Value" });
    input.addEventListener("input", () => {
      a.value = input.value;
      persist();
    });
    valueBox = h("label", { class: "small muted row", style: "gap:6px" }, a.kind === "fill" ? "Types" : a.kind === "select" ? "Option" : a.kind === "expectUrl" ? "Path" : "Text", input);
  }
  const move = (d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= flow.actions.length) return;
    [flow.actions[i], flow.actions[j]] = [flow.actions[j]!, flow.actions[i]!];
    repaint();
    persist();
  };
  const where = a.target ? (a.target.testId ? `${a.target.testIdAttr}="${a.target.testId}"` : a.target.css) : a.kind === "navigate" ? a.value ?? a.url : "";
  return h(
    "div",
    { class: `step${CHECKS.has(a.kind) ? " check" : ""}` },
    h("span", { class: "n" }),
    h("span", { class: "icon", title: a.kind }, ICON[a.kind]),
    h("div", { class: "body" }, text, valueBox, where ? h("span", { class: "where", title: where }, where, a.target && !a.target.stable && !a.target.testId ? " ⚠ positional" : "") : null),
    h(
      "div",
      { class: "tools" },
      h("button", { class: "small", title: "Move up", disabled: i === 0, onclick: () => move(-1) }, "↑"),
      h("button", { class: "small", title: "Move down", disabled: i === flow.actions.length - 1, onclick: () => move(1) }, "↓"),
      h(
        "button",
        {
          class: "small",
          title: "Delete this step",
          onclick: () => {
            flow.actions.splice(i, 1);
            repaint();
            persist();
          },
        },
        "✕"
      )
    )
  );
}

const pathOf = (url: string) => {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
};

// ── Right: test case or code ────────────────────────────────────────────────

const recordedSteps = () => flow.actions.filter((a) => !CHECKS.has(a.kind)).map((a) => a.text.trim()).filter(Boolean);
const recordedExpected = () => {
  const checks = flow.actions.filter((a) => CHECKS.has(a.kind)).map((a) => a.text.replace(/^Check (that )?/, "").trim());
  return checks.length ? checks.map((c) => c[0]!.toUpperCase() + c.slice(1)).join(". ") + "." : "The steps complete without an error.";
};

function renderRight(): void {
  const right = $("#right");
  const body = h("div", { class: "stack" });
  const tabs = h(
    "div",
    { class: "tabs", role: "tablist" },
    (
      [
        ["case", "📋 Test case"],
        ["cypress", "Cypress"],
        ["playwright", "Playwright"],
      ] as const
    ).map(([name, label]) =>
      h(
        "button",
        {
          role: "tab",
          class: view === name ? "on" : "",
          onclick: () => {
            view = name;
            renderRight();
          },
        },
        label
      )
    )
  );
  clear(right, tabs, body);
  if (view === "case") void renderCase(body);
  else renderCode(body, view);
}

function testName(): string {
  return (form?.el.querySelector<HTMLInputElement>("input[type=text]")?.value ?? "").trim() || flow.title || "Recorded flow";
}

function renderCode(box: HTMLElement, framework: Framework): void {
  const pre = h("pre", { class: "code" });
  const paint = () => {
    const code = exportFlow(flow, framework, testName());
    clear(pre, ...highlight(code));
    return code;
  };
  let code = paint();
  listeners.length = 0;
  listeners.push(() => (code = paint()));
  const todos = (code.match(/TODO:/g) ?? []).length;
  const copy = h(
    "button",
    {
      class: "primary",
      onclick: async () => {
        await navigator.clipboard.writeText(code);
        copy.textContent = "✓ Copied";
        setTimeout(() => (copy.textContent = "Copy"), 1500);
      },
    },
    "Copy"
  );
  const download = () => {
    const a = h("a", { href: URL.createObjectURL(new Blob([code], { type: "text/plain" })), download: fileNameFor(testName(), framework) });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  clear(
    box,
    h("div", { class: "row" }, copy, h("button", { onclick: download }, `Download ${fileNameFor(testName(), framework)}`)),
    todos ? h("div", { class: "notice warn" }, `${todos} step${todos === 1 ? " uses" : "s use"} a selector based on position, which breaks when the page layout changes. Adding a data-testid to those elements makes the test sturdy.`) : null,
    pre,
    h("p", { class: "muted small" }, framework === "cypress" ? "Save it under cypress/e2e/. Locators: data-testid → stable CSS → text." : "Save it under tests/. Locators: getByTestId → getByRole → stable CSS → getByLabel.")
  );
}

// Comments, strings and TODOs coloured; everything stays text.
function highlight(code: string): Node[] {
  const out: Node[] = [];
  for (const line of code.split("\n")) {
    const todo = line.indexOf("// TODO");
    const main = todo >= 0 ? line.slice(0, todo) : line;
    if (/^\s*\/\//.test(main)) out.push(h("span", { class: "c" }, main));
    else for (const [i, part] of main.split(/('(?:[^'\\]|\\.)*')/).entries()) out.push(i % 2 ? h("span", { class: "s" }, part) : document.createTextNode(part));
    if (todo >= 0) out.push(h("span", { class: "todo" }, line.slice(todo)));
    out.push(document.createTextNode("\n"));
  }
  return out;
}

async function renderCase(box: HTMLElement): Promise<void> {
  listeners.length = 0;
  const client = await getClient();
  if (!client) {
    clear(box, h("p", { class: "muted" }, "Sign in to save this flow as a test case. The Cypress and Playwright tabs work without signing in."), await signInForm(() => renderRight()));
    onAuthChanged(() => renderRight());
    return;
  }
  clear(box, h("div", { class: "loading" }, h("span", { class: "spinner" }), "Loading your projects…"));
  let picker: Awaited<ReturnType<typeof suitePicker>>;
  try {
    picker = await suitePicker(client, flow.startUrl);
  } catch (e) {
    clear(box, h("div", { class: "notice bad" }, errorText(e)), h("button", { onclick: () => renderRight() }, "Try again"));
    return;
  }
  // Kept while you look at the code tabs.
  if (!form) {
    form = caseForm({ title: flow.title ? `${flow.title}: ` : "", steps: recordedSteps(), expectedResult: recordedExpected() });
    form.steps.addEventListener("input", () => (stepsEdited = true));
  }
  const resync = h(
    "button",
    {
      class: "link small",
      onclick: () => {
        stepsEdited = false;
        form!.fill({ steps: recordedSteps(), expectedResult: recordedExpected() });
      },
    },
    "↺ Use the recorded steps"
  );
  listeners.push(() => {
    if (!stepsEdited) form!.fill({ steps: recordedSteps(), expectedResult: recordedExpected() });
  });

  const intent = h("input", { type: "text", maxlength: 1000, placeholder: "What does this flow check? e.g. a new customer can sign up (optional)" });
  const aiStatus = h("div");
  const ai = h("button", { onclick: () => void draft(client, picker, intent.value, ai, aiStatus) }, "✨ Write it up with AI");
  const save = h("button", { class: "primary block" }, "Save test case");
  const saveStatus = h("div", { class: "stack" });
  const refresh = () => {
    save.disabled = !picker.suiteId();
    save.textContent = picker.suiteId() ? "Save test case" : "Choose a suite to save";
  };
  picker.onChange(refresh);
  refresh();
  save.addEventListener("click", async () => {
    const body = form!.read(picker.suiteId());
    clear(saveStatus);
    if (typeof body === "string") return void saveStatus.append(h("div", { class: "notice bad" }, body));
    if (!picker.confirmSite()) return;
    save.disabled = true;
    save.textContent = "Saving…";
    try {
      const created = await client.createTestCase(body);
      await setSiteProject(flow.startUrl, picker.projectId());
      const { appUrl } = await endpoints();
      const link = `${appUrl}${casePath(picker.projectId(), body.suite, created.id)}`;
      saveStatus.append(h("div", { class: "notice ok" }, "✅ Saved. ", h("a", { onclick: () => openTab(link) }, "Open it in ServiceDesk4u"), " · Copy the Cypress or Playwright code from the tabs above to automate it."));
      save.textContent = "Save again as a new case";
    } catch (e) {
      saveStatus.append(h("div", { class: "notice bad" }, errorText(e)));
      save.textContent = "Save test case";
    }
    save.disabled = !picker.suiteId();
  });

  clear(box, picker.el, h("div", { class: "row" }, intent, ai), aiStatus, form.el, resync, save, saveStatus);
}

async function draft(client: Client, picker: { projectId(): string; suiteId(): string }, intent: string, button: HTMLButtonElement, status: HTMLElement): Promise<void> {
  clear(status);
  if (!picker.projectId()) return void status.append(h("div", { class: "notice warn" }, "Choose a project first: the write-up follows the project's wording."));
  const steps = flow.actions.map((a) => a.text.trim().slice(0, 300)).filter(Boolean).slice(0, 120);
  button.disabled = true;
  button.textContent = "✨ Writing…";
  try {
    const result = await client.draftTestCases({
      projectId: picker.projectId(),
      suiteId: picker.suiteId() || undefined,
      source: "flow",
      steps,
      intent: intent.trim() ? intent.trim().slice(0, 1000) : undefined,
      pageTitle: flow.title ? flow.title.slice(0, 200) : undefined,
      pageAddress: flow.startUrl.slice(0, 500),
    });
    const c = result.cases[0];
    if (!c) throw new Error("The assistant didn't write a test case. Try adding what the flow checks.");
    stepsEdited = true;
    form!.fill(c);
    status.append(
      h(
        "div",
        { class: "notice info" },
        "✨ Written by AI from your steps. Read it before saving.",
        result.followUpQuestions.length ? h("ul", { style: "margin:4px 0 0" }, result.followUpQuestions.map((q) => h("li", {}, q))) : null
      )
    );
  } catch (e) {
    status.append(h("div", { class: "notice bad" }, errorText(e)));
  }
  button.disabled = false;
  button.textContent = "✨ Write it up with AI";
}
