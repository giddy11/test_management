// src/content/clickEffects.ts
// The User Interaction Recorder (FR-20261208-417): what a click did in the
// page, watched for 1.5 seconds after it, in the page's own world (pageHook.ts):
//   - what took the click: a listener on the element or a parent (seen by
//     noting addEventListener calls from the start of the page), one only on
//     the page as a whole, the browser's own action (a link, a submit button),
//     or nothing. React and Vue handlers come from clickTrace.ts instead.
//   - the page changing: nodes added, removed or updated (MutationObserver),
//     net of nodes that were already changing before the click (a clock, an
//     animation) and of nodes that came and went (a ripple), and whether a
//     dialog, alert or menu appeared
//   - the app's state: the address changing, writes to localStorage and
//     sessionStorage, and React commits / Vue component updates when their
//     devtools hooks are on the page
// Requests and console errors aren't watched here: they are in the log
// already, matched to the click by time. Only counts, roles and paths are
// kept, never text, values or attributes. Any failure leaves the click
// unmeasured; it must never break the page.
import type { StepEffects } from "../shared/types";
import { EFFECT_WINDOW_MS } from "../../../client/src/lib/browserLog";

const CLICKISH = new Set(["click", "mousedown", "mouseup", "pointerdown", "pointerup", "touchstart", "touchend", "auxclick"]);
const BUSY_MS = 3000; // a node that changed this long before the click is "already changing"
const OPENED_ROLES = ["dialog", "alertdialog", "alert", "status", "menu", "listbox", "tooltip"];
const OPENED = `dialog, ${OPENED_ROLES.map((r) => `[role="${r}"]`).join(", ")}`;
const MAX_RECORDS = 5000; // per click: past this it stops counting (it changed, plenty)

type Listener = NonNullable<StepEffects["listener"]>;

// Set while the extension adds its own listeners (pageHook.ts's, the session
// replay's): those aren't the page's.
let own = false;
/** Runs `fn` without noting the listeners it adds as the page's. */
export function quietly<T>(fn: () => T): T {
  own = true;
  try {
    return fn();
  } finally {
    own = false;
  }
}

interface Watch {
  t: number; // when the click came (Date.now(), the same as the trace event's)
  pressT: number; // when the press began (pointerdown), or the click
  href: string;
  added: Set<Node>;
  removed: number;
  changed: number;
  records: number;
  opened?: string;
  storage: number;
  renders: number;
  listener?: Listener;
  timer: ReturnType<typeof setTimeout>;
}

/** Starts watching clicks; `send` gets each click's effects, keyed by the time of the click. */
export function watchClickEffects(send: (t: number, effects: StepEffects) => void): { onClick: (e: MouseEvent, t: number, frameworkHandler: boolean) => void } {
  // Listeners added before this ran can't be known: then "none" isn't said.
  const fromStart = document.readyState === "loading";
  const listeners = new WeakMap<EventTarget, Map<string, string>>(); // target → event type → a listener's name

  try {
    const original = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function (this: EventTarget, type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) {
      try {
        if (listener && !own && CLICKISH.has(type)) {
          let types = listeners.get(this);
          if (!types) listeners.set(this, (types = new Map()));
          const fn = typeof listener === "function" ? listener : listener.handleEvent;
          const name = typeof fn === "function" && fn.name ? fn.name.replace(/^bound /, "") : "";
          if (!types.get(type)) types.set(type, name);
        }
      } catch {
        /* never break the page */
      }
      return original.call(this, type, listener, options);
    };
  } catch {
    /* a frozen prototype: no listener info */
  }

  let watch: Watch | null = null;
  let pressT = 0;
  const lastChange = new WeakMap<Node, number>();
  const addedAt = new WeakMap<Node, number>();

  // ── State: storage writes and framework updates ───────────────────────────
  try {
    for (const name of ["setItem", "removeItem", "clear"] as const) {
      const original = Storage.prototype[name] as (...args: unknown[]) => unknown;
      (Storage.prototype as unknown as Record<string, unknown>)[name] = function (this: Storage, ...args: unknown[]) {
        if (watch) watch.storage++;
        return original.apply(this, args);
      };
    }
  } catch {
    /* no storage info */
  }

  // Wrapped when a click comes, so it works whichever loads first: the hooks
  // are only there when the React or Vue devtools are installed.
  const wrapped = new WeakSet<object>();
  const wrapDevtoolsHooks = () => {
    try {
      const w = window as unknown as Record<string, Record<string, unknown> | undefined>;
      const react = w.__REACT_DEVTOOLS_GLOBAL_HOOK__;
      if (react && typeof react.onCommitFiberRoot === "function" && !wrapped.has(react)) {
        wrapped.add(react);
        const original = react.onCommitFiberRoot as (...a: unknown[]) => unknown;
        react.onCommitFiberRoot = function (this: unknown, ...a: unknown[]) {
          if (watch) watch.renders++;
          return original.apply(this, a);
        };
      }
      const vue = w.__VUE_DEVTOOLS_GLOBAL_HOOK__;
      if (vue && typeof vue.emit === "function" && !wrapped.has(vue)) {
        wrapped.add(vue);
        const original = vue.emit as (...a: unknown[]) => unknown;
        vue.emit = function (this: unknown, event: unknown, ...a: unknown[]) {
          if (watch && event === "component:updated") watch.renders++;
          return original.call(this, event, ...a);
        };
      }
    } catch {
      /* no render counts */
    }
  };

  // ── The page changing ──────────────────────────────────────────────────────
  const ours = (n: Node) => {
    const el = n instanceof Element ? n : n.parentElement;
    return Boolean(el?.closest?.("[id^='servicedesk4u'], [data-servicedesk4u]"));
  };
  const busyBefore = (n: Node, w: Watch) => {
    const last = lastChange.get(n);
    return last !== undefined && last < w.pressT && last > w.pressT - BUSY_MS;
  };
  const meaningful = (n: Node) => n.nodeType === Node.ELEMENT_NODE || (n.nodeType === Node.TEXT_NODE && Boolean(n.textContent?.trim()));

  // Counts each change against the click being watched, and notes when each node last changed.
  const handle = (records: MutationRecord[]) => {
    const now = Date.now();
    const w = watch;
    for (const r of records) {
      // Already changing before the press: kept that way for the whole watch (its time isn't moved on).
      const busy = Boolean(w && busyBefore(r.target, w));
      if (w && w.records < MAX_RECORDS && !ours(r.target)) {
        w.records++;
        if (r.type === "childList") {
          r.addedNodes.forEach((n) => {
            addedAt.set(n, now);
            if (busy || !meaningful(n) || ours(n)) return;
            w.added.add(n);
            if (!w.opened && n instanceof Element) {
              const el = n.matches(OPENED) ? n : n.querySelector(OPENED);
              if (el) w.opened = openedName(el);
            }
          });
          r.removedNodes.forEach((n) => {
            if (!meaningful(n)) return;
            // Added since the press and gone again: a ripple, a spinner that flashed.
            if ((addedAt.get(n) ?? 0) >= w.pressT - 50) w.added.delete(n);
            else if (!busy) w.removed++;
          });
        } else if (!busy && !isInside(r.target, w.added)) {
          w.changed++;
          if (r.type === "attributes" && r.attributeName === "open" && r.target instanceof HTMLDialogElement && r.target.open && !w.opened) w.opened = "dialog";
        }
      } else if (r.type === "childList") r.addedNodes.forEach((n) => addedAt.set(n, now));
      if (!busy) lastChange.set(r.target, now);
    }
  };
  const observer = new MutationObserver(handle);
  const observe = () => observer.observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
  if (document.documentElement) observe();
  else document.addEventListener("readystatechange", observe, { once: true });

  // ── What took the click ────────────────────────────────────────────────────
  const hasClickListener = (t: EventTarget) => {
    const types = listeners.get(t);
    if (types) for (const type of CLICKISH) if (types.has(type)) return types.get(type) || "(anonymous)";
    const inline = (t as { onclick?: unknown }).onclick;
    return typeof inline === "function" ? inline.name || "(inline)" : null;
  };
  const isReactRoot = (el: Element) => Object.keys(el).some((k) => k.startsWith("__reactContainer$"));
  const listenerFor = (target: Element): Listener | undefined => {
    for (let el: Element | null = target; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
      if (isReactRoot(el)) break; // React listens here for everything: not this element's
      const name = hasClickListener(el);
      if (name) return { by: "dom", name };
    }
    const native = nativeAction(target);
    if (native) return { by: "native", name: native };
    if ([document.body, document.documentElement, document, window].some((t) => t && hasClickListener(t))) return { by: "page" };
    return fromStart ? { by: "none" } : undefined;
  };

  // ── One click ──────────────────────────────────────────────────────────────
  const finish = (w: Watch, left: boolean) => {
    clearTimeout(w.timer);
    if (watch === w) watch = null;
    let added = 0;
    w.added.forEach((n) => {
      if (n.isConnected) added++;
    });
    const href = location.href;
    const effects: StepEffects = {
      ms: Math.min(EFFECT_WINDOW_MS, Date.now() - w.t),
      dom: { added, removed: w.removed, changed: w.changed },
      ...(w.listener ? { listener: w.listener } : {}),
      ...(w.opened ? { opened: w.opened } : {}),
      ...(href !== w.href ? { route: routeOf(location) } : {}),
      ...(w.storage ? { storage: w.storage } : {}),
      ...(w.renders ? { renders: w.renders } : {}),
      ...(left ? { left: true } : {}),
    };
    send(w.t, effects);
  };

  quietly(() => window.addEventListener("pointerdown", () => (pressT = Date.now()), true));
  window.addEventListener(
    "pagehide",
    () => {
      if (!watch) return;
      handle(observer.takeRecords());
      finish(watch, true);
    },
    true
  );

  return {
    onClick(e, t, frameworkHandler) {
      try {
        handle(observer.takeRecords()); // changes before this click: the last click's, or "already changing"
        if (watch) finish(watch, false); // a new click ends the last one's watch
        wrapDevtoolsHooks();
        const target = e.target instanceof Element ? e.target : e.target instanceof Node ? e.target.parentElement : null;
        const w: Watch = {
          t,
          pressT: pressT && t - pressT < 2000 ? pressT : t,
          href: location.href,
          added: new Set(),
          removed: 0,
          changed: 0,
          records: 0,
          storage: 0,
          renders: 0,
          timer: setTimeout(() => {
            handle(observer.takeRecords()); // changes still queued belong to this click
            finish(w, false);
          }, EFFECT_WINDOW_MS),
        };
        if (target && !frameworkHandler) {
          const found = listenerFor(target);
          if (found) w.listener = found;
        }
        watch = w;
      } catch {
        /* this click goes unmeasured */
      }
    },
  };
}

function isInside(n: Node, added: Set<Node>): boolean {
  for (let p: Node | null = n; p; p = p.parentNode) if (added.has(p)) return true;
  return false;
}

function openedName(el: Element): string {
  if (el.tagName === "DIALOG") return "dialog";
  const role = el.getAttribute("role") ?? "";
  return role === "alertdialog" ? "dialog" : role === "status" ? "status message" : role === "listbox" ? "list" : role;
}

// The browser's own action for a click here: following a link, submitting a form…
function nativeAction(target: Element): string | null {
  const link = target.closest("a[href]");
  if (link) return (link.getAttribute("href") ?? "").startsWith("#") ? "jump within the page" : "follow the link";
  const control = target.closest("button, input, label, summary, select");
  if (!control) return null;
  if (control instanceof HTMLButtonElement) return control.form && control.type === "submit" ? "submit the form" : control.form && control.type === "reset" ? "reset the form" : null;
  if (control instanceof HTMLInputElement) {
    const type = control.type.toLowerCase();
    if ((type === "submit" || type === "image") && control.form) return "submit the form";
    if (type === "checkbox" || type === "radio") return "tick the box";
    return null;
  }
  if (control instanceof HTMLLabelElement) return control.control ? "focus or tick its field" : null;
  if (control.tagName === "SUMMARY") return "open or close the details";
  return null;
}

// The path, with a hash route kept ("#/customers/12"); never the query.
function routeOf(l: Location): string {
  return `${l.pathname}${l.hash.startsWith("#/") ? l.hash.replace(/\?.*$/, "") : ""}`.slice(0, 300);
}
