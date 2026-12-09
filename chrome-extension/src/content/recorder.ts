// src/content/recorder.ts
// Runs in the extension's isolated world, at document_start, only on sites
// where the user turned recording on. It:
//   - passes the page hook's console and network events to the background
//   - writes down what the tester does, as plain steps for "Steps to
//     reproduce": "Click the "Save" button", "Type in the "Email" field",
//     "Choose "Lagos" in "City"". What was typed is never recorded, only
//     which field; password fields are named but nothing more.
//   - while you record a flow on this tab (and only then), also sends each
//     action with a way to find its element again and what was typed, so it
//     can become a test case and Cypress/Playwright code. Password values are
//     still never sent. Shift+Alt+click on text adds a check that it's shown.
//   - adds to each click step what it did, from the page hook 1.5 s later
//     (clickEffects.ts), and notes clicks on disabled buttons
import { getSettings, onSettingsChanged } from "../shared/settings";
import type { ClickTrace, FlowActionEvent, FlowTarget, RecorderEvent } from "../shared/types";
import { REPLAY_CHUNK, REPLAY_CONFIG, REPLAY_HELLO, REPLAY_REQUEST, REPLAY_RESPONSE, decodeChunk, type ReplayConfig } from "./bridge";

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

  // Writes a step down; its time when it was sent (not when it repeats the last one).
  const step = (text: string, trace?: ClickTrace): number | null => {
    if (!text || text === lastStep) return null;
    lastStep = text;
    const t = Date.now();
    send({ kind: "step", text: text.slice(0, 480), t, url: `${location.origin}${location.pathname}`, ...(trace ? { trace } : {}) });
    return t;
  };

  // The page hook's click (it comes just before ours): what's behind the
  // element, and the time its effects will come back under.
  let lastClick: { t: number; trace?: ClickTrace } | null = null;
  const takeClick = () => {
    const found = lastClick && Date.now() - lastClick.t < 1000 ? lastClick : null;
    lastClick = null;
    return found;
  };
  // The hook's click time → the step's, for the effects 1.5 s later (FR-20261208-417).
  const clickSteps = new Map<number, number>();
  const clickStep = (text: string) => {
    const hook = takeClick();
    const t = step(text, hook?.trace);
    if (t === null || !hook) return;
    clickSteps.set(hook.t, t);
    if (clickSteps.size > 20) clickSteps.delete(clickSteps.keys().next().value!);
  };

  // Events from pageHook.ts (the page's own world).
  const onHookEvent = (e: Event) => {
    const detail = (e as CustomEvent).detail;
    if (typeof detail !== "string") return;
    try {
      const event = JSON.parse(detail) as RecorderEvent;
      if (event.kind === "step") step(event.text);
      else if (event.kind === "trace") lastClick = { t: event.t, ...(event.trace ? { trace: event.trace } : {}) };
      else if (event.kind === "effects") {
        const t = clickSteps.get(event.t);
        if (t === undefined) return; // a click that wrote no step (no name, or the same as the last)
        clickSteps.delete(event.t);
        send({ kind: "effects", t, effects: event.effects });
      }
      else if (event.kind === "console" || event.kind === "network") send(event);
    } catch {
      /* not ours */
    }
  };
  window.addEventListener(EVENT, onHookEvent);

  // ── Session replay: settings to the hook, the replay to the background ─────
  // Set when recording is turned off for this site while the page stays open
  // (its scripts remain until the page is reloaded).
  let siteOff = false;
  const sendConfig = async () => {
    try {
      const s = await getSettings();
      const config: ReplayConfig = siteOff
        ? { replay: false, maskText: false, bodies: "off" }
        : { replay: s.replay, maskText: s.replayMaskText, bodies: s.responseBodies };
      window.dispatchEvent(new CustomEvent(REPLAY_CONFIG, { detail: JSON.stringify(config) }));
    } catch {
      /* orphaned after an extension reload */
    }
  };
  window.addEventListener(REPLAY_HELLO, () => void sendConfig());
  void sendConfig();
  onSettingsChanged(() => void sendConfig());

  // The hook streams the replay in batches; the background keeps them for the
  // tab, so the replay outlives this page.
  window.addEventListener(REPLAY_CHUNK, (e) => {
    const detail = (e as CustomEvent).detail;
    const chunk = typeof detail === "string" ? decodeChunk(detail) : null;
    if (!chunk) return;
    try {
      chrome.runtime.sendMessage({ type: "replay:chunk", chunk }).catch(() => undefined);
    } catch {
      /* orphaned after an extension reload */
    }
  });

  // Recording was turned off or on for this site while the page stayed open:
  // stop the replay, or start it afresh (a new full snapshot), so a replay
  // never begins halfway.
  chrome.runtime.onMessage.addListener((message: { type?: string; on?: boolean }) => {
    if (message?.type !== "replay:sync") return false;
    siteOff = !message.on;
    void sendConfig();
    return false;
  });

  // A report is being made: the background asks for the batch not sent yet,
  // and reads the whole replay from its own store.
  chrome.runtime.onMessage.addListener((message: { type?: string }, _sender, sendResponse) => {
    if (message?.type !== "replay:get") return false;
    const nonce = crypto.randomUUID();
    const timer = setTimeout(() => {
      window.removeEventListener(REPLAY_RESPONSE, onReply);
      sendResponse({ chunk: null });
    }, 4000);
    const onReply = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (typeof detail !== "string" || !detail.startsWith(`${nonce}\n`)) return;
      clearTimeout(timer);
      window.removeEventListener(REPLAY_RESPONSE, onReply);
      sendResponse({ chunk: decodeChunk(detail.slice(nonce.length + 1)) });
    };
    window.addEventListener(REPLAY_RESPONSE, onReply);
    window.dispatchEvent(new CustomEvent(REPLAY_REQUEST, { detail: nonce }));
    return true;
  });

  // A full page load is a step too ("Open /contacts").
  step(`Open ${location.pathname}${location.search ? "?…" : ""}`);

  // ── Flow recording ──────────────────────────────────────────────────────────
  let flowOn = false;
  const typed = new WeakMap<Element, string>(); // the value last sent per field
  const here = () => `${location.origin}${location.pathname}`;
  const flow = (action: FlowActionEvent) => {
    if (flowOn) send({ kind: "flow", action });
  };
  const setFlow = (on: boolean) => {
    const was = flowOn;
    flowOn = on;
    if (on && !was) flow({ kind: "load", t: Date.now(), url: here(), title: document.title.slice(0, 200) });
  };
  chrome.runtime.onMessage.addListener((message: { type?: string; on?: boolean }) => {
    if (message?.type === "flow:mode") setFlow(Boolean(message.on));
    return false;
  });
  try {
    chrome.runtime.sendMessage({ type: "flow:query" }).then((r: { on?: boolean } | undefined) => setFlow(Boolean(r?.on)), () => undefined);
  } catch {
    /* orphaned */
  }

  const fill = (el: HTMLInputElement | HTMLTextAreaElement) => {
    const secret = el instanceof HTMLInputElement && (el.type === "password" || /cc-|one-time-code/.test(el.autocomplete));
    const value = secret ? "" : el.value.slice(0, 500);
    if (typed.get(el) === (secret ? `•${el.value.length}` : value)) return;
    typed.set(el, secret ? `•${el.value.length}` : value);
    const name = fieldName(el);
    flow({ kind: "fill", t: Date.now(), url: here(), target: targetOf(el), value, secret, text: secret ? `Enter the password in the ${quote(name)} field` : value ? `Type ${quote(clip(value, 80))} in the ${quote(name)} field` : `Clear the ${quote(name)} field` });
  };

  // Shift+Alt+click: "check this text is shown", instead of clicking.
  document.addEventListener(
    "click",
    (e) => {
      if (!flowOn || !e.shiftKey || !e.altKey) return;
      const el = e.target instanceof Element ? e.target : null;
      const text = el ? ((el as HTMLElement).innerText || el.textContent || "").replace(/\s+/g, " ").trim() : "";
      if (!el || !text) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const value = clip(text, 120);
      flow({ kind: "expectText", t: Date.now(), url: here(), target: targetOf(el), value, text: `Check the page shows ${quote(value)}` });
      const box = el as HTMLElement;
      const before = box.style.outline;
      box.style.outline = "3px solid #16a34a";
      setTimeout(() => (box.style.outline = before), 900);
    },
    true
  );

  document.addEventListener(
    "click",
    (e) => {
      if (!flowOn || (e.shiftKey && e.altKey)) return;
      const target = e.target instanceof Element ? e.target : null;
      const el = target?.closest<HTMLElement>(
        'button, a[href], [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], [role="switch"], [role="checkbox"], summary, input[type="submit"], input[type="button"], input[type="reset"], input[type="image"], label, [onclick], [data-testid], [data-cy], [data-test]'
      );
      if (!el || (el instanceof HTMLLabelElement && el.control) || el.closest("input[type=checkbox], input[type=radio]")) return;
      const name = accessibleName(el);
      flow({ kind: "click", t: Date.now(), url: here(), target: targetOf(el), text: name ? `Click the ${quote(name)} ${roleWord(el)}` : `Click ${el.tagName.toLowerCase()}` });
    },
    true
  );

  document.addEventListener(
    "change",
    (e) => {
      if (!flowOn) return;
      const el = e.target;
      if (el instanceof HTMLSelectElement) {
        const chosen = Array.from(el.selectedOptions).map((o) => o.text.trim()).join(", ");
        flow({ kind: "select", t: Date.now(), url: here(), target: targetOf(el), value: chosen.slice(0, 200), text: `Choose ${quote(chosen || "an option")} in ${quote(fieldName(el))}` });
      } else if (el instanceof HTMLInputElement) {
        const type = el.type.toLowerCase();
        if (type === "checkbox") flow({ kind: el.checked ? "check" : "uncheck", t: Date.now(), url: here(), target: targetOf(el), text: `${el.checked ? "Tick" : "Untick"} ${quote(fieldName(el))}` });
        else if (type === "radio") flow({ kind: "check", t: Date.now(), url: here(), target: targetOf(el), text: `Choose ${quote(fieldName(el))}` });
        else if (!["hidden", "submit", "button", "reset", "image", "file"].includes(type)) fill(el);
      } else if (el instanceof HTMLTextAreaElement) fill(el);
    },
    true
  );

  document.addEventListener(
    "keydown",
    (e) => {
      if (!flowOn || e.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
      const el = e.target;
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
      if (el instanceof HTMLTextAreaElement && e.key === "Enter") return; // a new line, not a submit
      if (el instanceof HTMLInputElement && ["checkbox", "radio", "button", "submit"].includes(el.type)) return;
      fill(el); // Enter comes before "change": write the text down first
      flow({ kind: "press", t: Date.now(), url: here(), target: targetOf(el), value: e.key, text: `Press ${e.key} in the ${quote(fieldName(el))} field` });
    },
    true
  );

  function targetOf(el: Element): FlowTarget {
    const tag = el.tagName.toLowerCase();
    const testIdAttr = ["data-testid", "data-test-id", "data-test", "data-cy", "data-qa"].find((a) => el.hasAttribute(a));
    const testId = testIdAttr ? el.getAttribute(testIdAttr)!.slice(0, 120) : undefined;
    const field = el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement;
    const { css, stable } = cssFor(el, testIdAttr);
    return {
      css,
      stable,
      testIdAttr,
      testId,
      role: roleOf(el),
      name: el instanceof HTMLElement && !field ? accessibleName(el) || undefined : undefined,
      label: field ? fieldName(el) : undefined,
      tag,
    };
  }

  function unique(selector: string): boolean {
    try {
      return document.querySelectorAll(selector).length === 1;
    } catch {
      return false;
    }
  }
  const attr = (name: string, value: string) => `[${name}="${value.replace(/["\\]/g, (c) => `\\${c}`)}"]`;

  function cssFor(el: Element, testIdAttr?: string): { css: string; stable: boolean } {
    const tag = el.tagName.toLowerCase();
    if (testIdAttr) {
      const s = attr(testIdAttr, el.getAttribute(testIdAttr)!);
      if (unique(s)) return { css: s, stable: true };
    }
    // Ids that look generated (React's :r1:, long hex, many digits) move between builds.
    if (el.id && !/[:]|\d{4,}|^[a-f0-9-]{12,}$/i.test(el.id) && unique(`#${CSS.escape(el.id)}`)) return { css: `#${CSS.escape(el.id)}`, stable: true };
    for (const a of ["name", "aria-label", "placeholder", "title", "alt"]) {
      const v = el.getAttribute(a);
      if (v && v.length <= 80) {
        const s = `${tag}${attr(a, v)}`;
        if (unique(s)) return { css: s, stable: true };
      }
    }
    if (el instanceof HTMLAnchorElement) {
      const href = el.getAttribute("href");
      if (href && href.length <= 120 && !href.startsWith("javascript:")) {
        const s = `a${attr("href", href)}`;
        if (unique(s)) return { css: s, stable: true };
      }
    }
    // A short path from the nearest ancestor with a usable id.
    const parts: string[] = [];
    let node: Element | null = el;
    while (node && node !== document.documentElement && parts.length < 5) {
      if (node !== el && node.id && !/[:]|\d{4,}/.test(node.id)) {
        parts.unshift(`#${CSS.escape(node.id)}`);
        break;
      }
      const parent: Element | null = node.parentElement;
      const t = node.tagName.toLowerCase();
      const same = parent ? Array.from(parent.children).filter((c) => c.tagName === node!.tagName) : [];
      parts.unshift(same.length > 1 ? `${t}:nth-of-type(${same.indexOf(node) + 1})` : t);
      node = parent;
    }
    return { css: parts.join(" > "), stable: false };
  }

  function roleOf(el: Element): string | undefined {
    const explicit = el.getAttribute("role");
    if (explicit) return explicit.split(" ")[0];
    const tag = el.tagName.toLowerCase();
    if (tag === "button" || tag === "summary") return "button";
    if (tag === "a" && el.hasAttribute("href")) return "link";
    if (tag === "select") return (el as HTMLSelectElement).multiple ? "listbox" : "combobox";
    if (tag === "textarea") return "textbox";
    if (el instanceof HTMLInputElement) {
      const type = el.type.toLowerCase();
      if (["submit", "button", "reset", "image"].includes(type)) return "button";
      if (type === "checkbox") return "checkbox";
      if (type === "radio") return "radio";
      if (type === "range") return "slider";
      if (type === "search") return "searchbox";
      if (["text", "email", "tel", "url", ""].includes(type)) return "textbox";
    }
    return undefined;
  }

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
      clickStep(`Click the ${quote(name)} ${roleWord(el)}`);
    },
    true
  );

  // A disabled button gets no click at all: write the click down from the
  // press, marked as not passed on (FR-20261208-417).
  document.addEventListener(
    "pointerup",
    (e) => {
      const target = e.target instanceof Element ? e.target : null;
      const el = target?.closest<HTMLElement>('button, input[type="submit"], input[type="button"], input[type="reset"]');
      if (!el?.matches(":disabled")) return;
      const name = accessibleName(el);
      const t = name ? step(`Click the ${quote(name)} ${roleWord(el)}`) : null;
      if (t !== null) send({ kind: "effects", t, effects: { ms: 0, disabled: true, dom: { added: 0, removed: 0, changed: 0 } } });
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
