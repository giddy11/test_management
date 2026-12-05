// src/content/recorder.ts
// Runs in the extension's isolated world, at document_start, only on sites
// where the user turned recording on. It:
//   - passes the page hook's console and network events to the background
//   - writes down what the tester does, as plain steps for "Steps to
//     reproduce": "Click the "Save" button", "Type in the "Email" field",
//     "Choose "Lagos" in "City"". What was typed is never recorded, only
//     which field; password fields are named but nothing more.
import { getSettings, onSettingsChanged } from "../shared/settings";
import type { RecorderEvent } from "../shared/types";
import { REPLAY_CONFIG, REPLAY_HELLO, REPLAY_REQUEST, REPLAY_RESPONSE, type ReplayConfig } from "./bridge";

const EVENT = "__servicedesk4u_recorder";
const MAX_EVENTS_PER_SECOND = 30;

declare global {
  interface Window {
    __servicedesk4uRecorder?: boolean;
  }
}

(() => {
  if (window.__servicedesk4uRecorder) return;
  window.__servicedesk4uRecorder = true;

  let windowStart = 0;
  let sentThisSecond = 0;
  let lastStep = "";

  const send = (event: RecorderEvent) => {
    const now = Date.now();
    if (now - windowStart > 1000) {
      windowStart = now;
      sentThisSecond = 0;
    }
    if (++sentThisSecond > MAX_EVENTS_PER_SECOND) return; // a page logging in a loop
    try {
      chrome.runtime.sendMessage({ type: "recorder:event", event }).catch(() => undefined);
    } catch {
      // The extension was reloaded or removed: this script is orphaned. Stop.
      window.removeEventListener(EVENT, onHookEvent);
    }
  };

  const step = (text: string) => {
    if (!text || text === lastStep) return;
    lastStep = text;
    send({ kind: "step", text: text.slice(0, 480), t: Date.now(), url: `${location.origin}${location.pathname}` });
  };

  // Events from pageHook.ts (the page's own world).
  const onHookEvent = (e: Event) => {
    const detail = (e as CustomEvent).detail;
    if (typeof detail !== "string") return;
    try {
      const event = JSON.parse(detail) as RecorderEvent;
      if (event.kind === "step") step(event.text);
      else if (event.kind === "console" || event.kind === "network") send(event);
    } catch {
      /* not ours */
    }
  };
  window.addEventListener(EVENT, onHookEvent);

  // ── Session replay: settings to the hook, the replay to the background ─────
  const sendConfig = async () => {
    try {
      const s = await getSettings();
      window.dispatchEvent(new CustomEvent(REPLAY_CONFIG, { detail: JSON.stringify({ replay: s.replay, maskText: s.replayMaskText } satisfies ReplayConfig) }));
    } catch {
      /* orphaned after an extension reload */
    }
  };
  window.addEventListener(REPLAY_HELLO, () => void sendConfig());
  void sendConfig();
  onSettingsChanged(() => void sendConfig());

  chrome.runtime.onMessage.addListener((message: { type?: string }, _sender, sendResponse) => {
    if (message?.type !== "replay:get") return false;
    const nonce = crypto.randomUUID();
    const timer = setTimeout(() => {
      window.removeEventListener(REPLAY_RESPONSE, onReply);
      sendResponse(null);
    }, 4000);
    const onReply = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (typeof detail !== "string" || !detail.startsWith(`${nonce}\n`)) return;
      clearTimeout(timer);
      window.removeEventListener(REPLAY_RESPONSE, onReply);
      const [, events, seconds] = detail.split("\n", 3);
      const json = detail.slice(detail.indexOf("\n", detail.indexOf("\n", nonce.length + 1) + 1) + 1);
      sendResponse(Number(events) > 0 ? { json, events: Number(events), seconds: Number(seconds) } : null);
    };
    window.addEventListener(REPLAY_RESPONSE, onReply);
    window.dispatchEvent(new CustomEvent(REPLAY_REQUEST, { detail: nonce }));
    return true;
  });

  // A full page load is a step too ("Open /contacts").
  step(`Open ${location.pathname}${location.search ? "?…" : ""}`);

  // ── What the tester does ────────────────────────────────────────────────────
  document.addEventListener(
    "click",
    (e) => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;
      const el = target.closest<HTMLElement>(
        'button, a[href], [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], [role="switch"], summary, input[type="submit"], input[type="button"], input[type="reset"], label'
      );
      if (!el) return;
      // Checkboxes, radios and text fields are written down on "change".
      if (el instanceof HTMLLabelElement && el.control) return;
      const name = accessibleName(el);
      if (!name) return;
      step(`Click the ${quote(name)} ${roleWord(el)}`);
    },
    true
  );

  document.addEventListener(
    "change",
    (e) => {
      const el = e.target;
      if (el instanceof HTMLSelectElement) {
        const chosen = Array.from(el.selectedOptions).map((o) => o.text.trim()).filter(Boolean).join(", ");
        step(`Choose ${quote(chosen || "an option")} in ${quote(fieldName(el))}`);
      } else if (el instanceof HTMLInputElement) {
        const type = el.type.toLowerCase();
        if (type === "checkbox") step(`${el.checked ? "Tick" : "Untick"} ${quote(fieldName(el))}`);
        else if (type === "radio") step(`Choose ${quote(fieldName(el))}`);
        else if (type === "file") step(`Attach a file in ${quote(fieldName(el))}`);
        else if (!["hidden", "submit", "button", "reset", "image"].includes(type)) step(`Type in the ${quote(fieldName(el))} field`);
      } else if (el instanceof HTMLTextAreaElement) {
        step(`Type in the ${quote(fieldName(el))} field`);
      }
    },
    true
  );

  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Enter" || e.isComposing) return;
      const el = e.target;
      if (el instanceof HTMLInputElement && !["checkbox", "radio", "button", "submit"].includes(el.type)) step(`Press Enter in the ${quote(fieldName(el))} field`);
    },
    true
  );

  // ── Naming things the way a tester would ───────────────────────────────────
  function accessibleName(el: HTMLElement): string {
    const aria = el.getAttribute("aria-label")?.trim();
    if (aria) return clip(aria);
    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) {
      const text = labelledBy
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent?.trim() ?? "")
        .join(" ")
        .trim();
      if (text) return clip(text);
    }
    if (el instanceof HTMLInputElement) return clip(el.value || el.title || el.name);
    const text = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
    if (text) return clip(text);
    const img = el.querySelector("img[alt], svg[aria-label]");
    const alt = img?.getAttribute("alt") ?? img?.getAttribute("aria-label");
    return clip(alt?.trim() || el.title?.trim() || "");
  }

  function fieldName(el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement): string {
    const aria = el.getAttribute("aria-label")?.trim();
    if (aria) return clip(aria);
    const label = el.labels?.[0]?.textContent?.replace(/\s+/g, " ").trim();
    if (label) return clip(label);
    if ("placeholder" in el && el.placeholder) return clip(el.placeholder);
    return clip(el.name || el.id || el.type || "field");
  }

  function roleWord(el: HTMLElement): string {
    const role = el.getAttribute("role");
    if (role === "tab") return "tab";
    if (role === "menuitem") return "menu item";
    if (role === "option") return "option";
    if (role === "switch") return "switch";
    if (el instanceof HTMLAnchorElement || role === "link") return "link";
    return "button";
  }

  function clip(text: string, max = 60): string {
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
  }

  function quote(text: string): string {
    return `"${text}"`;
  }
})();
