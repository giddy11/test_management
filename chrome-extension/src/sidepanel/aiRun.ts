// src/sidepanel/aiRun.ts
// "Run with AI" on a test case in the Runs tab. An AI agent carries out the
// case's steps on the page in the tester's tab, one action at a time: this file
// reads the page (agentPage.readPage), asks the API for the next action
// (POST /ai/browser-test-step), carries it out (agentPage.actOnPage), and
// repeats until the AI gives its verdict, which the tester then accepts or not.
//
// The limits are enforced here, not left to the AI:
//   - one tab: the tab in front when the run started. The run pauses while
//     another tab is in front, and ends if that tab is closed;
//   - one site: the run ends if the tab leaves the site it started on, and the
//     AI can only navigate within it. If the project lists its websites, the
//     run can only start on one of them (the server checks this too);
//   - no secrets: agentPage never reads the values of password and similar
//     fields and refuses to type into them;
//   - the tester is asked before a click that looks irreversible (delete, pay,
//     send…) or that the AI says can't be undone;
//   - at most MAX_STEPS actions, and a Stop button. Closing the side panel
//     stops the run too, since the loop lives here.
// It uses the page access the extension already has (the site's permission,
// or "all sites" for screenshots): no debugger, so no extra permission.
import { BROWSER } from "../shared/browser";
import { type Client, errorText } from "../shared/api";
import { clear, h } from "../shared/dom";
import { requestScreenshotAccess } from "../shared/recordEverywhere";
import { sitePattern } from "../shared/settings";
import type { BrowserHistoryEntry, BrowserStep, BrowserVerdict } from "../shared/types";
import { actOnPage, readPage, removeBadge, type ActResult, type PageReading } from "./agentPage";
import { siteWarning } from "../shared/projectPlaces";
import { activeTab, plural } from "./ui";

const MAX_STEPS = 25;
const OUTLINE_CHARS = 30_000;
const BADGE = "🤖 ServiceDesk4u AI is testing this page";
// Clicks on these ask the tester first, whatever the AI says.
const RISKY =
  /\b(delete|remove|destroy|erase|discard|pay|pay now|purchase|buy|place order|checkout|send|transfer|refund|unsubscribe|deactivate|close account|cancel (my )?(account|subscription|order)|publish)\b/i;
const VERDICT_TEXT: Record<BrowserVerdict, { icon: string; title: string; cls: string }> = {
  pass: { icon: "✅", title: "Passed", cls: "ok" },
  fail: { icon: "❌", title: "Failed", cls: "bad" },
  blocked: { icon: "⛔", title: "Blocked", cls: "warn" },
};

let running = false; // one run at a time in this panel

export interface AiRunCase {
  projectId: string;
  testCaseId: string;
}

export interface AiVerdict {
  status: BrowserVerdict;
  actual: string;
  summary: string;
}

type Ending =
  | { kind: "verdict"; verdict: BrowserVerdict; actual: string; summary: string }
  | { kind: "stopped" }
  | { kind: "error"; message: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// The site a host belongs to: app.example.com and www.example.com are one
// site; example.co.uk keeps three labels; localhost and IPs are themselves.
function siteOf(host: string): string {
  if (/^[\d.]+$|^\[|^localhost$/.test(host)) return host;
  const parts = host.split(".");
  const keep = parts.length >= 3 && parts[parts.length - 1]!.length === 2 && parts[parts.length - 2]!.length <= 3 ? 3 : 2;
  return parts.slice(-keep).join(".");
}

function hostOf(url: string | undefined): string {
  try {
    return new URL(url ?? "").hostname;
  } catch {
    return "";
  }
}

function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}`.slice(0, 120) || "/";
  } catch {
    return url.slice(0, 120);
  }
}

// 'button "Save contact"' for element 12, from the outline the AI saw.
function labelOf(outline: string, ref: number): string {
  if (!ref) return "";
  const line = outline.split("\n").find((l) => l.startsWith(`[${ref}] `));
  const m = line?.match(/^\[\d+\] (\S+)(?: "([^"]*)")?/);
  return m ? (m[2] ? `${m[1]} "${m[2]}"` : m[1]!) : `element ${ref}`;
}

function describe(step: BrowserStep, label: string): string {
  const what = label || `element ${step.ref}`;
  switch (step.action) {
    case "click":
      return `Click ${what}`;
    case "type":
      return `Type “${step.text.slice(0, 60)}” into ${what}`;
    case "select":
      return `Choose “${step.text.slice(0, 60)}” in ${what}`;
    case "press":
      return `Press ${step.key}`;
    case "scroll":
      return `Scroll ${step.direction}`;
    case "navigate":
      return `Go to ${step.url}`;
    case "wait":
      return "Wait for the page";
    default:
      return step.action;
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

// The visible part of the tab as a JPEG small enough for the API (≤450 000
// base64 characters). null when the browser won't capture it.
async function screenshot(windowId: number): Promise<{ mimeType: "image/jpeg"; data: string } | null> {
  try {
    const url = await chrome.tabs.captureVisibleTab(windowId, { format: "jpeg", quality: 80 });
    const bitmap = await createImageBitmap(await (await fetch(url)).blob());
    for (const [width, quality] of [
      [1280, 0.7],
      [1024, 0.6],
      [800, 0.5],
    ] as const) {
      const scale = Math.min(1, width / bitmap.width);
      const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
      canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const data = await blobToBase64(await canvas.convertToBlob({ type: "image/jpeg", quality }));
      if (data.length <= 440_000) return { mimeType: "image/jpeg", data };
    }
  } catch {
    /* a page the browser won't capture, or no permission: carry on without */
  }
  return null;
}

// Waits for the page to finish loading after an action, then a moment more
// for what the page does on its own (rendering, a toast).
async function settle(tabId: number): Promise<void> {
  await sleep(500);
  for (let i = 0; i < 40; i++) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab || tab.status === "complete") break;
    await sleep(250);
  }
  await sleep(500);
}

export function aiRunPanel(client: Client, tc: AiRunCase, onAccept: (v: AiVerdict) => void | Promise<void>, onClose: () => void): HTMLElement {
  const box = h("div", { class: "card soft stack", style: "padding:10px" });
  let stopped = false;
  let onStop: (() => void)[] = [];
  const stop = () => {
    stopped = true;
    const waiting = onStop;
    onStop = [];
    waiting.forEach((f) => f());
  };

  // ── Before the run ──────────────────────────────────────────────────────
  function paintSetup(): void {
    const notes = h("textarea", { rows: 2, maxlength: 2000, placeholder: "Anything it should know, like test data to use (optional). Never a password: sign in first." });
    const shots = h("input", { type: "checkbox", checked: true });
    const status = h("div");
    // The tab to test, known before the click so the permission request
    // below is the first thing the click does (the browser needs that).
    let tab: chrome.tabs.Tab | undefined;
    void activeTab().then(async (t) => {
      tab = t;
      // The server only runs the AI on the project's own websites, when it
      // lists them: say so now rather than after Start.
      const projects = await client.listProjects().catch(() => []);
      const warning = siteWarning(projects.find((p) => p.id === tc.projectId), t?.url);
      if (warning) {
        start.disabled = true;
        clear(status, h("div", { class: "notice warn" }, `The AI only tests this project's own websites. ${warning} Open one of them in this tab, then open Run with AI again.`));
      }
    });

    const start = h("button", { class: "primary small" }, "▶ Start");
    start.addEventListener("click", async () => {
      clear(status);
      if (running) return void status.append(h("div", { class: "notice warn" }, "Another AI run is going in this panel. Stop it first."));
      const pattern = tab?.url ? sitePattern(tab.url) : null;
      if (!tab?.id || !pattern) return void status.append(h("div", { class: "notice warn" }, "Open the page you want to test in this tab first (a web page, not a browser page)."));
      const granted = await (shots.checked ? requestScreenshotAccess() : chrome.permissions.request({ origins: [pattern] }).catch(() => false));
      let useShots = shots.checked && granted;
      if (!granted) {
        if (!(await chrome.permissions.contains({ origins: [pattern] }).catch(() => false))) {
          return void status.append(h("div", { class: "notice warn" }, `${BROWSER}'s permission wasn't given, so the AI can't use this page.`));
        }
        useShots = false;
      }
      const now = await activeTab();
      if (now?.id !== tab.id) return void status.append(h("div", { class: "notice warn" }, "The tab changed. Click Start again on the page you want to test."));
      void run(now, notes.value.trim(), useShots, shots.checked && !useShots);
    });

    clear(
      box,
      h("strong", {}, "🤖 Run with AI"),
      h(
        "p",
        { class: "muted small", style: "margin:0" },
        "The AI follows this test case's steps on the page in front of you, clicking and typing like a tester, then tells you whether it passed. You can watch it and stop it at any time."
      ),
      notes,
      h(
        "div",
        {},
        h("label", { class: "choice small" }, shots, "📸 Let the AI see screenshots"),
        h("div", { class: "muted small", style: "margin-left:24px" }, `It works better with them. ${BROWSER} asks your permission the first time.`)
      ),
      h("div", { class: "actions" }, start, h("button", { class: "small", onclick: onClose }, "Cancel")),
      status
    );
  }

  // ── The run ─────────────────────────────────────────────────────────────
  async function run(tab: chrome.tabs.Tab, notes: string, useShots: boolean, shotsRefused: boolean): Promise<void> {
    running = true;
    stopped = false;
    const tabId = tab.id!;
    const site = siteOf(hostOf(tab.url));
    const history: BrowserHistoryEntry[] = [];
    let credits = 0;
    let imagesIgnored = false;

    const counter = h("span", { class: "muted small" });
    const thought = h("div", { class: "muted small", style: "font-style:italic" });
    const list = h("ol", { class: "small", style: "margin:0;padding-left:20px;max-height:220px;overflow:auto" });
    const alert = h("div");
    clear(
      box,
      h("div", { class: "row between" }, h("strong", {}, "🤖 The AI is running this test"), counter),
      shotsRefused ? h("div", { class: "notice warn" }, `Running without screenshots: ${BROWSER}'s permission wasn't given.`) : null,
      thought,
      list,
      alert,
      h("div", { class: "actions" }, h("button", { class: "bad small", onclick: stop }, "■ Stop"))
    );

    // The tab in front and not minimised; pauses until it is. null: closed or stopped.
    const front = async (): Promise<chrome.tabs.Tab | "closed" | null> => {
      for (let paused = false; ; ) {
        if (stopped) return null;
        const t = await chrome.tabs.get(tabId).catch(() => null);
        if (!t) return "closed";
        const win = t.active ? await chrome.windows.get(t.windowId).catch(() => null) : null;
        if (t.active && win && win.state !== "minimized") {
          if (paused) clear(alert);
          return t;
        }
        if (!paused) clear(alert, h("div", { class: "notice warn" }, "Paused: switch back to the tab being tested to carry on."));
        paused = true;
        await sleep(1000);
      }
    };

    const ask = (text: string): Promise<boolean> =>
      new Promise((resolve) => {
        const answer = (yes: boolean) => {
          clear(alert);
          resolve(yes);
        };
        onStop.push(() => answer(false));
        clear(
          alert,
          h(
            "div",
            { class: "notice warn stack" },
            text,
            h("div", { class: "actions" }, h("button", { class: "primary small", onclick: () => answer(true) }, "Allow it"), h("button", { class: "small", onclick: () => answer(false) }, "Stop the run"))
          )
        );
      });

    const perform = async (step: BrowserStep, page: PageReading): Promise<string> => {
      const before = (await chrome.tabs.get(tabId).catch(() => null))?.url;
      let result: ActResult;
      if (step.action === "navigate") {
        let target: URL;
        try {
          target = new URL(step.url, page.url);
        } catch {
          return "failed: that address isn't valid";
        }
        if (!/^https?:$/.test(target.protocol) || siteOf(target.hostname) !== site) return `not allowed: ${target.host} isn't the site under test`;
        await chrome.tabs.update(tabId, { url: target.href });
        result = { ok: true, message: "done" };
      } else if (step.action === "wait") {
        await sleep(2000);
        result = { ok: true, message: "waited 2 seconds" };
      } else {
        try {
          const [first] = await chrome.scripting.executeScript({
            target: { tabId },
            func: actOnPage,
            args: [{ action: step.action as "click", ref: step.ref, text: step.text, key: step.key, direction: step.direction }],
          });
          result = (first?.result as ActResult | undefined) ?? { ok: true, message: "done (the page changed)" };
        } catch (e) {
          // The click navigated away while the script was finishing.
          result = /frame|navigat|removed|closed/i.test(errorText(e)) ? { ok: true, message: "done (the page changed)" } : { ok: false, message: errorText(e) };
        }
      }
      await settle(tabId);
      const after = (await chrome.tabs.get(tabId).catch(() => null))?.url;
      const moved = after && before && after !== before ? `; the page is now ${shortUrl(after)}` : "";
      return `${result.ok ? result.message : `failed: ${result.message}`}${moved}`;
    };

    let ending: Ending;
    try {
      ending = await (async (): Promise<Ending> => {
        for (;;) {
          if (stopped) return { kind: "stopped" };
          if (history.length >= MAX_STEPS) {
            return { kind: "verdict", verdict: "blocked", actual: `The AI used all ${MAX_STEPS} actions without finishing the case.`, summary: "" };
          }
          counter.textContent = `action ${history.length + 1} of up to ${MAX_STEPS}`;
          const t = await front();
          if (t === null) return { kind: "stopped" };
          if (t === "closed") return { kind: "verdict", verdict: "blocked", actual: "The tab being tested was closed.", summary: "" };
          if (siteOf(hostOf(t.url)) !== site) {
            return { kind: "verdict", verdict: "blocked", actual: `The tab left ${site} (it's now on ${hostOf(t.url) || "a browser page"}), so the run stopped.`, summary: "" };
          }

          thought.textContent = "Reading the page…";
          let page: PageReading;
          try {
            const [first] = await chrome.scripting.executeScript({ target: { tabId }, func: readPage, args: [OUTLINE_CHARS, BADGE] });
            if (!first?.result) throw new Error("no answer");
            page = first.result as PageReading;
          } catch (e) {
            return { kind: "error", message: `Couldn't read the page: ${errorText(e)}` };
          }
          const image = useShots ? await screenshot(t.windowId) : null;

          thought.textContent = "Thinking…";
          // A slow model can take a minute or more: show it's still working.
          const asked = Date.now();
          const ticker = setInterval(() => {
            const seconds = Math.round((Date.now() - asked) / 1000);
            if (seconds >= 15) thought.textContent = `Thinking… ${seconds}s (some AI models take a minute or two)`;
          }, 1000);
          let reply: Awaited<ReturnType<typeof client.browserTestStep>>;
          try {
            reply = await client.browserTestStep({
              projectId: tc.projectId,
              testCaseId: tc.testCaseId,
              ...(notes ? { notes } : {}),
              page,
              ...(image ? { images: [image] } : {}),
              history,
              maxSteps: MAX_STEPS,
            });
          } finally {
            clearInterval(ticker);
          }
          if (stopped) return { kind: "stopped" };
          credits += reply.creditsCharged;
          imagesIgnored ||= reply.imagesIgnored;
          const step = reply.step;
          if (step.action === "finish") return { kind: "verdict", verdict: step.verdict ?? "blocked", actual: step.actual, summary: step.summary };

          const label = labelOf(page.outline, step.ref);
          const mark = h("span", { class: "muted" }, " …");
          const item = h("li", { title: step.thought }, describe(step, label), mark);
          list.append(item);
          list.scrollTop = list.scrollHeight;
          thought.textContent = step.thought;

          if (step.irreversible || (step.action === "click" && RISKY.test(label))) {
            const yes = await ask(`The AI wants to: ${describe(step, label)}. This may not be undoable. Allow it?`);
            if (!yes) {
              mark.textContent = " (not allowed)";
              stopped = true;
              return { kind: "stopped" };
            }
          }
          const outcome = await perform(step, page);
          const failed = outcome.startsWith("failed") || outcome.startsWith("not allowed");
          mark.textContent = failed ? ` ⚠ ${outcome}` : outcome.includes("the page is now") ? ` ✓ → ${outcome.split("the page is now ")[1]}` : " ✓";
          mark.className = failed ? "" : "muted";
          if (failed) mark.style.color = "var(--warn)";
          history.push({ action: step.action, caseStep: step.caseStep, ref: step.ref, label, text: step.text, key: step.key, url: step.url, thought: step.thought, outcome });
        }
      })();
    } catch (e) {
      ending = { kind: "error", message: errorText(e) };
    } finally {
      running = false;
      await chrome.scripting.executeScript({ target: { tabId }, func: removeBadge }).catch(() => undefined);
    }
    paintEnd(ending, list, history.length, credits, imagesIgnored);
  }

  // ── After the run ───────────────────────────────────────────────────────
  function paintEnd(ending: Ending, list: HTMLElement, actions: number, credits: number, imagesIgnored: boolean): void {
    const again = h("button", { class: "small", onclick: () => paintSetup() }, "↻ Run again");
    const close = h("button", { class: "link small", onclick: onClose }, "Close");
    list.style.maxHeight = "160px";
    const log = actions ? h("details", {}, h("summary", { class: "small muted" }, `What it did (${plural(actions, "action")})`), list) : null;
    const used = credits ? h("div", { class: "muted small" }, `Used ${credits.toLocaleString()} AI token${credits === 1 ? "" : "s"}.`) : null;
    const blind = imagesIgnored ? h("div", { class: "muted small" }, "The AI model can't see images, so it worked from the page's text only.") : null;

    if (ending.kind === "stopped") {
      clear(box, h("strong", {}, "■ Stopped"), h("p", { class: "muted small", style: "margin:0" }, `The run stopped after ${plural(actions, "action")}. Nothing was saved.`), log, used, h("div", { class: "actions" }, again, close));
      return;
    }
    if (ending.kind === "error") {
      clear(box, h("strong", {}, "🤖 The run didn't finish"), h("div", { class: "notice bad" }, ending.message), log, used, h("div", { class: "actions" }, again, close));
      return;
    }
    const v = VERDICT_TEXT[ending.verdict];
    const status = h("div");
    const saveAs = (verdict: BrowserVerdict, primary: boolean) =>
      h(
        "button",
        {
          class: `small${primary ? ` ${VERDICT_TEXT[verdict].cls} on` : ""}`,
          onclick: async () => {
            clear(status);
            try {
              await onAccept({ status: verdict, actual: ending.actual, summary: ending.summary });
            } catch (e) {
              status.append(h("div", { class: "notice bad" }, errorText(e)));
            }
          },
        },
        `Save as ${VERDICT_TEXT[verdict].title.toLowerCase()}`
      );
    clear(
      box,
      h("strong", {}, `${v.icon} The AI says: ${v.title}`),
      ending.summary ? h("p", { class: "small", style: "margin:0" }, ending.summary) : null,
      ending.actual ? h("div", { class: `notice ${v.cls}` }, ending.actual) : null,
      log,
      used,
      blind,
      h("p", { class: "muted small", style: "margin:0" }, "Check it before you save: the result is recorded under your name."),
      h(
        "div",
        { class: "actions" },
        saveAs(ending.verdict, true),
        ...(["pass", "fail", "blocked"] as const).filter((x) => x !== ending.verdict).map((x) => saveAs(x, false)),
        again,
        close
      ),
      status
    );
  }

  paintSetup();
  return box;
}
