// src/background/a11y.ts
// Quick accessibility check: runs axe-core (the engine behind Chrome
// Lighthouse's accessibility audit) on the page you're on, against WCAG 2.x A
// and AA plus best practices, and opens a11y.html with the results to review
// and file as bugs.
//
// The screenshot is taken first, while Chrome's activeTab grant from your
// click is fresh, and the position of each failing element is measured at the
// same moment so it can be outlined on that screenshot.
import { BROWSER } from "../shared/browser";
import { putItem } from "../shared/captureStore";
import type { A11yScan, A11yViolation } from "../shared/types";
import { browserDescription } from "./capture";

const MAX_NODES = 25; // per rule; the count of all of them is kept

type AxeSummary = Omit<A11yScan, "id" | "createdAt" | "tabId" | "url" | "title" | "browser" | "screenshot">;

export type ScanReply = { ok: true; scanId: string } | { ok: false; error: string; needsPermission?: boolean };

export async function scanAccessibility(tab: chrome.tabs.Tab): Promise<ScanReply> {
  if (tab.id === undefined || !tab.url || !/^https?:|^file:/i.test(tab.url)) return { ok: false, error: "Open the page you want to check first." };
  const tabId = tab.id;
  let screenshot: string | null = null;
  try {
    screenshot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
  } catch {
    // Still worth checking without a picture.
  }

  let result: AxeSummary | null = null;
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["axe.min.js"] });
    const [first] = await chrome.scripting.executeScript({ target: { tabId }, args: [MAX_NODES], func: runAxe });
    result = (first?.result as AxeSummary | undefined) ?? null;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const needsPermission = /permission|Cannot access|activeTab|host/i.test(message);
    return {
      ok: false,
      error: needsPermission ? `${BROWSER} only lets the extension check a page right after you click its icon or right-click the page. Start the check from there.` : `The check didn't run: ${message}`,
      needsPermission,
    };
  }
  if (!result) return { ok: false, error: "The check didn't return anything. Reload the page and try again." };

  const order = { critical: 0, serious: 1, moderate: 2, minor: 3 } as const;
  result.violations.sort((a, b) => (order[a.impact ?? "minor"] ?? 4) - (order[b.impact ?? "minor"] ?? 4) || b.nodeCount - a.nodeCount);
  const scan: A11yScan = {
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    tabId,
    url: tab.url,
    title: tab.title ?? "",
    browser: await browserDescription(),
    screenshot,
    ...result,
  };
  await putItem("scans", scan);
  await chrome.tabs.create({ url: chrome.runtime.getURL(`a11y.html#${scan.id}`), index: (tab.index ?? 0) + 1, openerTabId: tabId });
  return { ok: true, scanId: scan.id };
}

// Runs inside the page (the extension's isolated world, where axe.min.js was
// just loaded). Must be self-contained.
async function runAxe(maxNodes: number) {
  const axe = (window as unknown as { axe: { run: (ctx: Document, opts: unknown) => Promise<AxeResults> } }).axe;
  interface AxeNode {
    target: (string | string[])[];
    html: string;
    failureSummary?: string;
  }
  interface AxeResults {
    violations: { id: string; impact: string | null; help: string; description: string; helpUrl: string; tags: string[]; nodes: AxeNode[] }[];
    passes: unknown[];
    incomplete: unknown[];
    testEngine: { version: string };
  }
  const r = await axe.run(document, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] },
    resultTypes: ["violations"],
  });
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const rectOf = (target: AxeNode["target"]) => {
    if (target.length !== 1 || typeof target[0] !== "string") return null; // inside a frame or shadow root
    let el: Element | null = null;
    try {
      el = document.querySelector(target[0]);
    } catch {
      return null;
    }
    if (!el) return null;
    const b = el.getBoundingClientRect();
    if (b.width < 1 || b.height < 1 || b.bottom < 0 || b.right < 0 || b.top > vh || b.left > vw) return null;
    return { x: b.left, y: b.top, w: b.width, h: b.height };
  };
  return {
    violations: r.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      description: v.description,
      helpUrl: v.helpUrl,
      tags: v.tags,
      nodeCount: v.nodes.length,
      nodes: v.nodes.slice(0, maxNodes).map((n) => ({
        target: n.target.map((t) => (Array.isArray(t) ? t.join(" ⟫ ") : t)).join(" → "),
        html: n.html.slice(0, 400),
        failureSummary: (n.failureSummary ?? "").slice(0, 800),
        rect: rectOf(n.target),
      })),
    })) as A11yViolation[],
    passes: r.passes.length,
    incomplete: r.incomplete.length,
    engine: `axe-core ${r.testEngine.version}`,
    viewport: { width: vw, height: vh, dpr: window.devicePixelRatio },
  };
}
