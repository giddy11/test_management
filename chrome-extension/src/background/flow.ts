// src/background/flow.ts
// Recording a flow: what the tester does on one tab, as structured actions,
// to become a test case and Cypress/Playwright code (flow.html).
//
// The flow being recorded lives in chrome.storage.session, so it survives the
// service worker stopping, and the side panel watches it for its live list.
// The recorder content script only sends actions while the background says
// this tab is recording (flow:mode / flow:query), so nothing typed is ever
// sent otherwise. One flow at a time.
import { putItem } from "../shared/captureStore";
import { sitePattern } from "../shared/settings";
import type { Flow, FlowAction, FlowActionEvent } from "../shared/types";
import { activeSites } from "./sites";

export const FLOW_KEY = "flow:active";
export const MAX_FLOW_ACTIONS = 150;
const NAVIGATION_FOLLOWS_MS = 10_000; // a page load this soon after an action is its result

export type FlowStartReply = { ok: true } | { ok: false; error: string; needsSite?: string };
export type FlowStopReply = { ok: true; flowId: string } | { ok: false; error: string };

// One change at a time: actions arrive quickly and each rewrites the flow.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => undefined);
  return next;
}

export async function activeFlow(): Promise<Flow | null> {
  return ((await chrome.storage.session.get(FLOW_KEY))[FLOW_KEY] as Flow | undefined) ?? null;
}
const save = (flow: Flow | null) => (flow ? chrome.storage.session.set({ [FLOW_KEY]: flow }) : chrome.storage.session.remove(FLOW_KEY));

const address = (url: string) => {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return url;
  }
};
const pathOf = (url: string) => {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
};

export function startFlow(tab: chrome.tabs.Tab): Promise<FlowStartReply> {
  return serial(async () => {
    if (tab.id === undefined || !tab.url || !/^https?:/i.test(tab.url)) return { ok: false, error: "Open the page the flow starts on first." };
    const current = await activeFlow();
    if (current) return { ok: false, error: "A flow is already being recorded. Stop it or throw it away first." };
    const pattern = sitePattern(tab.url);
    if (!pattern || !(await activeSites()).includes(pattern)) {
      return { ok: false, error: "Turn recording on for this site to record a flow.", needsSite: pattern ?? undefined };
    }
    const now = Date.now();
    const url = address(tab.url);
    const flow: Flow = {
      id: crypto.randomUUID(),
      createdAt: now,
      endedAt: null,
      tabId: tab.id,
      startUrl: url,
      title: tab.title?.slice(0, 200) ?? "",
      actions: [{ id: crypto.randomUUID(), t: now, kind: "navigate", text: `Open ${url}`, target: null, value: url, url }],
    };
    await save(flow);
    await chrome.action.setBadgeText({ tabId: tab.id, text: "REC" });
    await chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: "#dc2626" });
    // The recorder may not be on this page yet (recording was turned on
    // without a reload): put it there. It asks flow:query when it starts.
    const told = await chrome.tabs.sendMessage(tab.id, { type: "flow:mode", on: true }).then(
      () => true,
      () => false
    );
    if (!told) await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content/recorder.js"] }).catch(() => undefined);
    return { ok: true };
  });
}

export async function isRecordingFlow(tabId: number | undefined): Promise<boolean> {
  const flow = await activeFlow();
  return Boolean(flow && tabId !== undefined && flow.tabId === tabId);
}

const INTERACTIONS = new Set(["click", "fill", "select", "check", "uncheck", "press"]);

export function flowEvent(tabId: number, event: FlowActionEvent): Promise<void> {
  return serial(async () => {
    const flow = await activeFlow();
    if (!flow || flow.tabId !== tabId || flow.actions.length >= MAX_FLOW_ACTIONS) return;
    const last = flow.actions[flow.actions.length - 1];
    if (event.kind === "load") {
      const lastUrl = last?.kind === "expectUrl" || last?.kind === "navigate" ? last.url : flow.actions.filter((a) => a.kind !== "expectText").at(-1)?.url;
      if (event.url === lastUrl) return; // the same page again (the recorder starting, a reload)
      const path = pathOf(event.url);
      if (last && INTERACTIONS.has(last.kind) && event.t - last.t < NAVIGATION_FOLLOWS_MS) {
        // Clicking "Save" took you to /contacts: worth checking.
        flow.actions.push({ id: crypto.randomUUID(), t: event.t, kind: "expectUrl", text: `Check the address is ${path}`, target: null, value: path, url: event.url });
      } else {
        flow.actions.push({ id: crypto.randomUUID(), t: event.t, kind: "navigate", text: `Open ${event.url}`, target: null, value: event.url, url: event.url });
      }
    } else {
      const action: FlowAction = { id: crypto.randomUUID(), ...event };
      // Typing in the same field again replaces what was typed before.
      if (action.kind === "fill" && last?.kind === "fill" && last.target?.css === action.target?.css) flow.actions[flow.actions.length - 1] = action;
      else flow.actions.push(action);
    }
    await save(flow);
  });
}

export function addFlowCheck(kind: "expectText" | "expectUrl", value: string): Promise<{ ok: boolean; error?: string }> {
  return serial(async () => {
    const flow = await activeFlow();
    if (!flow) return { ok: false, error: "No flow is being recorded." };
    const v = value.trim().slice(0, 200);
    if (!v) return { ok: false, error: "Write what to check." };
    if (flow.actions.length >= MAX_FLOW_ACTIONS) return { ok: false, error: `A flow holds ${MAX_FLOW_ACTIONS} steps. Stop and save this one.` };
    const url = flow.actions.at(-1)?.url ?? flow.startUrl;
    flow.actions.push({ id: crypto.randomUUID(), t: Date.now(), kind, text: kind === "expectText" ? `Check the page shows "${v}"` : `Check the address is ${v}`, target: null, value: v, url });
    await save(flow);
    return { ok: true };
  });
}

async function finish(flow: Flow): Promise<void> {
  await save(null);
  if (flow.tabId !== null) {
    await chrome.action.setBadgeText({ tabId: flow.tabId, text: "" }).catch(() => undefined);
    await chrome.tabs.sendMessage(flow.tabId, { type: "flow:mode", on: false }).catch(() => undefined);
  }
}

export function stopFlow(): Promise<FlowStopReply> {
  return serial(async () => {
    const flow = await activeFlow();
    if (!flow) return { ok: false, error: "No flow is being recorded." };
    flow.endedAt = Date.now();
    await putItem("flows", flow);
    await finish(flow);
    const tab = flow.tabId !== null ? await chrome.tabs.get(flow.tabId).catch(() => null) : null;
    await chrome.tabs.create({ url: chrome.runtime.getURL(`flow.html#${flow.id}`), ...(tab ? { index: tab.index + 1, windowId: tab.windowId } : {}) });
    return { ok: true, flowId: flow.id };
  });
}

export function discardFlow(): Promise<void> {
  return serial(async () => {
    const flow = await activeFlow();
    if (flow) await finish(flow);
  });
}

// Closing the tab ends the flow; what was recorded is kept.
export async function flowTabClosed(tabId: number): Promise<void> {
  if (await isRecordingFlow(tabId)) await stopFlow();
}
