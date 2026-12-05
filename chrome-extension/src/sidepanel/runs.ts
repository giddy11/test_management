// src/sidepanel/runs.ts
// Test runs, next to the app being tested: pick a run still in progress, go
// through its test cases and mark each Pass / Fail / Blocked / Skip (the same
// results as the web app's run page, PATCH /test-run-results/:id). A failed
// case can be reported as a bug with the case's steps, expected result and
// what actually happened already filled in, linked to the case and the run.
// "Run with AI" lets an AI agent carry out the case on the page instead
// (aiRun.ts); the tester accepts its verdict before anything is saved.
import { type Client, errorText } from "../shared/api";
import { clear, h, timeAgo } from "../shared/dom";
import { send } from "../shared/messages";
import type { ResultStatus, RunContext, RunResult, TestRun } from "../shared/types";
import { activeTab, appLink, empty, loading, plural, problem, projectPicker, segmentBar } from "./ui";
import { aiRunPanel } from "./aiRun";

const STATUS_LABEL: Record<ResultStatus, string> = { pass: "Passed", fail: "Failed", blocked: "Blocked", skipped: "Skipped" };
const STATUS_BADGE: Record<ResultStatus, string> = { pass: "ok", fail: "bad", blocked: "warn", skipped: "" };

export function mountRuns(pane: HTMLElement, client: Client): void {
  const picker = h("div");
  const list = h("div", { class: "stack" });
  clear(pane, picker, list);
  void projectPicker(client, picker, (projectId) => void fillRuns(client, pane, projectId, list));
}

async function fillRuns(client: Client, pane: HTMLElement, projectId: string, list: HTMLElement): Promise<void> {
  clear(list, loading("Loading test runs…"));
  let runs: TestRun[];
  try {
    runs = await client.pendingRuns(projectId);
  } catch (e) {
    clear(list, problem(e, () => void fillRuns(client, pane, projectId, list)));
    return;
  }
  if (!runs.length) {
    clear(list, empty("🧪", "No runs in progress", "When someone starts a test run in this project, it shows up here so you can work through it next to the app."));
    return;
  }
  clear(
    list,
    runs.map((run) =>
      h(
        "button",
        { class: "guide-row", onclick: () => void showRun(client, pane, run) },
        h("strong", {}, run.name),
        h("span", { class: "muted small" }, [run.createdByName ? `Started by ${run.createdByName}` : "Started", timeAgo(run.createdAt)].join(" · "))
      )
    )
  );
}

async function showRun(client: Client, pane: HTMLElement, run: TestRun): Promise<void> {
  const back = h("button", { class: "link small", onclick: () => mountRuns(pane, client) }, "← All runs");
  clear(pane, back, loading("Opening the run…"));
  let results: RunResult[];
  try {
    results = await client.runResults(run.id);
  } catch (e) {
    clear(pane, back, problem(e, () => void showRun(client, pane, run)));
    return;
  }

  const head = h("div", { class: "stack" });
  const filterBox = h("div", { class: "seg" });
  const list = h("div", { class: "stack" });
  let filter: "todo" | "all" | "fail" = results.some((r) => !r.status) ? "todo" : "all";

  const refreshHead = () => {
    const c = (s: ResultStatus) => results.filter((r) => r.status === s).length;
    const done = results.filter((r) => r.status).length;
    clear(
      head,
      segmentBar(results.length, [
        { n: c("pass"), cls: "done" },
        { n: c("fail"), cls: "issue" },
        { n: c("blocked"), cls: "blocked" },
        { n: c("skipped"), cls: "skipped" },
      ]),
      h(
        "span",
        { class: "muted small" },
        `${done} of ${results.length} run`,
        c("pass") ? ` · ${c("pass")} passed` : "",
        c("fail") ? ` · ${c("fail")} failed` : "",
        c("blocked") ? ` · ${c("blocked")} blocked` : "",
        c("skipped") ? ` · ${c("skipped")} skipped` : ""
      )
    );
    clear(
      filterBox,
      (
        [
          ["todo", `To do (${results.length - done})`],
          ["fail", `Failed (${c("fail") + c("blocked")})`],
          ["all", `All (${results.length})`],
        ] as const
      ).map(([key, label]) =>
        h(
          "button",
          {
            class: `small${filter === key ? " on" : ""}`,
            onclick: () => {
              filter = key;
              refreshHead();
              paintList();
            },
          },
          label
        )
      )
    );
  };

  const paintList = () => {
    const shown = results.filter((r) => (filter === "todo" ? !r.status : filter === "fail" ? r.status === "fail" || r.status === "blocked" : true));
    if (!shown.length) {
      clear(list, filter === "todo" ? empty("🎉", "All cases run", "Every test case in this run has a result.") : h("p", { class: "muted small" }, "Nothing here."));
      return;
    }
    clear(
      list,
      shown.map((r, i) => resultCard(client, run, r, i === 0 && filter === "todo", () => {
        refreshHead();
        // Keep the card in place until the next filter change, so it doesn't
        // jump away mid-click; just move focus to the next one to do.
      }))
    );
  };

  clear(
    pane,
    h("div", { class: "head" }, h("div", { class: "row between" }, back, appLink(`/projects/${run.projectId}/runs/${run.id}`)), h("h1", {}, run.name), head),
    filterBox,
    list
  );
  refreshHead();
  paintList();
}

function resultCard(client: Client, run: TestRun, r: RunResult, open: boolean, onChange: () => void): HTMLElement {
  const card = h("details", { class: "check result", open });
  let editing: ResultStatus | null = null;
  // "Run with AI", while it's open: shown in place of the result buttons.
  let ai: HTMLElement | null = null;
  const openAi = () => {
    ai = aiRunPanel(
      client,
      { projectId: run.projectId, testCaseId: r.testCaseId },
      async (v) => {
        ai = null;
        await save(v.status, v.status === "pass" ? undefined : `${v.actual || v.summary} (Found by running the case with AI.)`);
      },
      () => {
        ai = null;
        paint();
      }
    );
    paint();
  };
  const aiButton = () => h("button", { class: "small", title: "The AI carries out the steps on this page and says whether it passed", onclick: openAi }, "🤖 Run with AI");

  const paint = () => {
    card.className = `check result${r.status === "pass" ? " done" : r.status === "fail" ? " issue" : r.status === "blocked" ? " blocked" : ""}`;
    const steps = r.caseSteps ?? [];
    clear(
      card,
      h(
        "summary",
        {},
        h("span", { class: "check-title grow" }, r.caseTitle ?? "Untitled test case"),
        r.casePriority ? h("span", { class: "badge" }, r.casePriority) : null,
        r.status ? h("span", { class: `badge ${STATUS_BADGE[r.status]}` }, STATUS_LABEL[r.status]) : null
      ),
      r.caseDescription ? h("p", { class: "small muted" }, r.caseDescription) : null,
      steps.length ? h("ol", { class: "items" }, steps.map((s, i) => h("li", {}, h("span", { class: "n" }, `${i + 1}.`), h("span", {}, s)))) : null,
      r.caseExpectedResult ? h("div", { class: "expected-box small" }, h("strong", {}, "Expected: "), r.caseExpectedResult) : null,
      r.actualResult && !editing && !ai ? h("div", { class: "note" }, h("strong", {}, "Actual: "), r.actualResult) : null,
      ai ?? actions()
    );
  };

  const save = async (status: ResultStatus | null, actualResult?: string) => {
    const before = { status: r.status, actualResult: r.actualResult };
    r.status = status;
    if (actualResult !== undefined) r.actualResult = actualResult;
    editing = null;
    paint();
    onChange();
    try {
      await client.updateResult(r.id, { status, ...(actualResult !== undefined ? { actualResult } : {}) });
    } catch (e) {
      Object.assign(r, before);
      paint();
      onChange();
      card.append(h("div", { class: "notice bad" }, errorText(e)));
    }
  };

  const actions = (): HTMLElement => {
    if (editing) {
      const note = h("textarea", { rows: 3, maxlength: 5000, placeholder: editing === "fail" ? "What actually happened?" : "What's stopping you from running it?" });
      note.value = r.actualResult ?? "";
      setTimeout(() => note.focus());
      const status = editing;
      const ok = h("button", { class: `${status === "fail" ? "bad" : "warn"} on small`, onclick: () => note.value.trim() && void save(status, note.value.trim()) }, status === "fail" ? "Save as failed" : "Save as blocked");
      note.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) ok.click();
      });
      return h("div", { class: "stack" }, note, h("div", { class: "actions" }, ok, h("button", { class: "small", onclick: () => ((editing = null), paint()) }, "Cancel")));
    }
    if (r.status === "fail") {
      return h(
        "div",
        { class: "actions" },
        h("button", { class: "primary small", onclick: () => void reportBug(run, r, card) }, "🐞 Report a bug"),
        h("button", { class: "small", onclick: () => ((editing = "fail"), paint()) }, "Edit"),
        h("button", { class: "ok small", onclick: () => void save("pass") }, "✓ Passes now"),
        aiButton(),
        h("button", { class: "link small", onclick: () => void save(null) }, "Clear")
      );
    }
    return h(
      "div",
      { class: "actions" },
      h("button", { class: `ok small${r.status === "pass" ? " on" : ""}`, onclick: () => void save(r.status === "pass" ? null : "pass") }, "✓ Pass"),
      h("button", { class: "bad small", onclick: () => ((editing = "fail"), paint()) }, "✕ Fail"),
      h("button", { class: `warn small${r.status === "blocked" ? " on" : ""}`, onclick: () => (r.status === "blocked" ? void save(null) : ((editing = "blocked"), paint())) }, "⛔ Blocked"),
      h("button", { class: `small${r.status === "skipped" ? " on" : ""}`, onclick: () => void save(r.status === "skipped" ? null : "skipped") }, "Skip"),
      aiButton()
    );
  };

  paint();
  return card;
}

async function reportBug(run: TestRun, r: RunResult, card: HTMLElement): Promise<void> {
  const context: RunContext = {
    runId: run.id,
    runName: run.name,
    projectId: run.projectId,
    resultId: r.id,
    testCaseId: r.testCaseId,
    caseTitle: r.caseTitle ?? "Untitled test case",
    actualResult: r.actualResult ?? "",
    steps: r.caseSteps ?? [],
    expected: r.caseExpectedResult,
  };
  const tab = await activeTab();
  const reply = await send({ type: "capture", tabId: tab?.id, run: context });
  if (!reply.ok) card.append(h("div", { class: "notice bad" }, reply.error));
  else card.append(h("div", { class: "notice info" }, `Report opened in a new tab. ${plural(context.steps.length, "step")} and the expected result are filled in.`));
}
