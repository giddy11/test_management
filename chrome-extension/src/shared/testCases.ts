// src/shared/testCases.ts
// The test case form flow.html and session.html share, the project → suite
// pickers, and saving to ServiceDesk4u within the server's limits.
import { type Client, errorText } from "./api";
import { clear, h } from "./dom";
import { confirmSite, siteWarning } from "./projectPlaces";
import { siteProject } from "./siteProject";
import { type CreateTestCaseBody, type DraftedTestCase, type Project, TEST_CASE_PRIORITIES, type TestCasePriority, type TestSuite } from "./types";

// The server's limits (testCase.schema.js), with room the form enforces.
export const CASE_LIMITS = { title: 200, description: 5000, steps: 60, step: 1000, expectedResult: 4000, tags: 10, tag: 40 };

export const fit = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1)}…`);
export const casePath = (projectId: string, suiteId: string, caseId: string) => `/projects/${projectId}/suites/${suiteId}/cases/${caseId}`;

export interface CaseForm {
  el: HTMLElement;
  fill(c: Partial<DraftedTestCase>): void;
  // The body to save, or what's missing.
  read(suite: string): CreateTestCaseBody | string;
  steps: HTMLTextAreaElement;
}

export function caseForm(initial: Partial<DraftedTestCase> = {}): CaseForm {
  const title = h("input", { type: "text", maxlength: CASE_LIMITS.title, placeholder: "e.g. Sign in with a valid email and password" });
  const description = h("textarea", { rows: 2, maxlength: CASE_LIMITS.description, placeholder: "What this checks and why (optional)" });
  const steps = h("textarea", { rows: 6, placeholder: "One step per line" });
  const expected = h("textarea", { rows: 2, maxlength: CASE_LIMITS.expectedResult, placeholder: "What should happen" });
  const priority = h("select", {}, TEST_CASE_PRIORITIES.map((p) => h("option", { value: p }, p)));
  const tags = h("input", { type: "text", placeholder: "e.g. smoke, sign-in" });
  const fill = (c: Partial<DraftedTestCase>) => {
    if (c.title !== undefined) title.value = c.title;
    if (c.description !== undefined) description.value = c.description;
    if (c.steps !== undefined) steps.value = c.steps.join("\n");
    if (c.expectedResult !== undefined) expected.value = c.expectedResult;
    if (c.priority !== undefined) priority.value = c.priority;
    if (c.tags !== undefined) tags.value = c.tags.join(", ");
  };
  priority.value = "Medium";
  fill(initial);
  const el = h(
    "div",
    { class: "stack" },
    h("label", { class: "field" }, "Title", title),
    h("label", { class: "field" }, "Description", description),
    h("label", { class: "field" }, "Steps", steps),
    h("label", { class: "field" }, "Expected result", expected),
    h("div", { class: "row" }, h("label", { class: "field" }, "Priority", priority), h("label", { class: "field grow" }, "Tags", tags))
  );
  return {
    el,
    fill,
    steps,
    read(suite) {
      const lines = steps.value
        .split("\n")
        .map((s) => s.replace(/^\s*\d+[.)]\s*/, "").trim())
        .filter(Boolean);
      if (!title.value.trim()) return "Give the test case a title.";
      if (!lines.length) return "Add at least one step.";
      if (!expected.value.trim()) return "Write the expected result.";
      if (lines.length > CASE_LIMITS.steps) return `A test case here holds ${CASE_LIMITS.steps} steps; this one has ${lines.length}. Merge or split some.`;
      return {
        suite,
        title: fit(title.value.trim(), CASE_LIMITS.title),
        description: description.value.trim() ? fit(description.value.trim(), CASE_LIMITS.description) : undefined,
        steps: lines.map((s) => fit(s, CASE_LIMITS.step)),
        expectedResult: fit(expected.value.trim(), CASE_LIMITS.expectedResult),
        priority: priority.value as TestCasePriority,
        tags: [...new Set(tags.value.split(",").map((t) => fit(t.trim(), CASE_LIMITS.tag)).filter(Boolean))].slice(0, CASE_LIMITS.tags),
      };
    },
  };
}

export interface SuitePicker {
  el: HTMLElement;
  projectId(): string;
  suiteId(): string;
  onChange(fn: () => void): void;
  // Asks first if the project lists other websites than the page's. true = go ahead.
  confirmSite(): boolean;
}

// Project, then that project's suites. Starts on the project of the site
// (or `preferred`) when there is one.
export async function suitePicker(client: Client, url: string | undefined, preferred: string | null = null): Promise<SuitePicker> {
  const projects: Project[] = await client.listProjects();
  const project = h("select", {}, h("option", { value: "" }, "Choose a project…"), projects.map((p) => h("option", { value: p.id }, p.name)));
  const suite = h("select", { disabled: true }, h("option", { value: "" }, "Choose a project first"));
  const note = h("div");
  const listeners: (() => void)[] = [];
  const changed = () => listeners.forEach((fn) => fn());
  const onSite = preferred ?? (await siteProject(url));
  project.value = onSite && projects.some((p) => p.id === onSite) ? onSite : projects.length === 1 ? projects[0]!.id : "";

  const SUITE_KEY = "testCases:suite";
  const loadSuites = async () => {
    clear(note);
    suite.disabled = true;
    if (!project.value) {
      clear(suite, h("option", { value: "" }, "Choose a project first"));
      changed();
      return;
    }
    clear(suite, h("option", { value: "" }, "Loading suites…"));
    let suites: TestSuite[] = [];
    try {
      suites = await client.listSuites(project.value);
    } catch (e) {
      clear(suite, h("option", { value: "" }, "Couldn't load suites"));
      note.append(h("div", { class: "notice bad" }, errorText(e)));
      changed();
      return;
    }
    if (!suites.length) {
      clear(suite, h("option", { value: "" }, "No suites in this project"));
      note.append(h("div", { class: "notice warn" }, "Test cases live in a suite. Create one in ServiceDesk4u (Test suites → New suite), then pick it here."));
      changed();
      return;
    }
    clear(suite, suites.map((s) => h("option", { value: s.id }, `${s.name} (${s.caseCount})`)));
    const remembered = (await chrome.storage.local.get(SUITE_KEY))[SUITE_KEY] as string | undefined;
    if (remembered && suites.some((s) => s.id === remembered)) suite.value = remembered;
    suite.disabled = false;
    changed();
  };
  const siteNote = h("div");
  const checkSite = () => {
    const w = siteWarning(projects.find((p) => p.id === project.value), url);
    clear(siteNote, w ? h("div", { class: "notice warn small" }, `⚠ ${w}`) : null);
  };
  checkSite();
  project.addEventListener("change", () => {
    checkSite();
    void loadSuites();
  });
  suite.addEventListener("change", () => {
    void chrome.storage.local.set({ [SUITE_KEY]: suite.value });
    changed();
  });
  void loadSuites();
  return {
    el: h("div", { class: "stack" }, h("div", { class: "row" }, h("label", { class: "field grow" }, "Project", project), h("label", { class: "field grow" }, "Suite", suite)), siteNote, note),
    projectId: () => project.value,
    suiteId: () => (suite.disabled ? "" : suite.value),
    onChange: (fn) => listeners.push(fn),
    confirmSite: () => confirmSite(projects.find((p) => p.id === project.value), url),
  };
}
