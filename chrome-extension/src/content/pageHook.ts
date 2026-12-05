// src/content/pageHook.ts
// Runs in the page's own JavaScript world (world: "MAIN"), at document_start,
// only on sites where the user turned recording on. It watches what the
// extension's isolated world can't see:
//   - console.error / console.warn, uncaught errors, unhandled rejections
//   - fetch and XMLHttpRequest: method, address (query string and fragment
//     removed), status and timing. Never headers, cookies or bodies.
//   - single-page-app navigation (history.pushState / replaceState / popstate)
// Each event is handed to recorder.ts as a JSON string on a window event; the
// recorder passes it to the background, which keeps the last few minutes.
// Nothing here changes what the page does: every wrapper calls the original.
import type { RecorderEvent } from "../shared/types";

const EVENT = "__servicedesk4u_recorder";
const MAX_TEXT = 600;

declare global {
  interface Window {
    __servicedesk4uHooked?: boolean;
  }
}

(() => {
  if (window.__servicedesk4uHooked) return;
  window.__servicedesk4uHooked = true;

  const emit = (event: RecorderEvent) => {
    try {
      window.dispatchEvent(new CustomEvent(EVENT, { detail: JSON.stringify(event) }));
    } catch {
      /* never break the page */
    }
  };

  const here = () => cleanUrl(location.href);

  // ── Console ────────────────────────────────────────────────────────────────
  for (const level of ["error", "warn"] as const) {
    const original = console[level];
    console[level] = function (this: Console, ...args: unknown[]) {
      emit({ kind: "console", level, message: describeArgs(args), t: Date.now(), url: here() });
      return original.apply(this, args);
    };
  }

  window.addEventListener("error", (e) => {
    if (!(e instanceof ErrorEvent)) return; // a failed image or script load: the network log has it
    const where = e.filename ? ` (${cleanUrl(e.filename)}:${e.lineno}:${e.colno})` : "";
    emit({ kind: "console", level: "exception", message: clip(`${e.error ? describe(e.error) : e.message}${where}`), t: Date.now(), url: here() });
  });

  window.addEventListener("unhandledrejection", (e) => {
    emit({ kind: "console", level: "rejection", message: clip(`Unhandled promise rejection: ${describe(e.reason)}`), t: Date.now(), url: here() });
  });

  // ── Network ────────────────────────────────────────────────────────────────
  const originalFetch = window.fetch;
  window.fetch = function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
    const started = performance.now();
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const url = cleanUrl(input instanceof Request ? input.url : String(input));
    const promise = originalFetch.call(this, input, init);
    promise.then(
      (res) => emit({ kind: "network", method, url, status: res.status, ms: Math.round(performance.now() - started), t: Date.now() }),
      (err: unknown) =>
        emit({ kind: "network", method, url, status: 0, ms: Math.round(performance.now() - started), t: Date.now(), error: clip(describe(err), 200) })
    );
    return promise;
  } as typeof window.fetch;

  const xhrInfo = new WeakMap<XMLHttpRequest, { method: string; url: string; started: number }>();
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
    xhrInfo.set(this, { method: String(method).toUpperCase(), url: cleanUrl(String(url)), started: 0 });
    return (originalOpen as (...a: unknown[]) => void).call(this, method, url, ...rest);
  } as typeof XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.send = function (this: XMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null) {
    const info = xhrInfo.get(this);
    if (info) {
      info.started = performance.now();
      this.addEventListener("loadend", () => {
        emit({
          kind: "network",
          method: info.method,
          url: info.url,
          status: this.status,
          ms: Math.round(performance.now() - info.started),
          t: Date.now(),
          ...(this.status === 0 ? { error: "No response (network error, blocked or cancelled)" } : {}),
        });
      });
    }
    return originalSend.call(this, body);
  };

  // ── Single-page-app navigation ─────────────────────────────────────────────
  let lastPath = location.pathname;
  const navigated = () => {
    if (location.pathname === lastPath) return;
    lastPath = location.pathname;
    emit({ kind: "step", text: `Go to ${location.pathname}`, t: Date.now(), url: here() });
  };
  for (const name of ["pushState", "replaceState"] as const) {
    const original = history[name];
    history[name] = function (this: History, ...args: Parameters<History["pushState"]>) {
      const result = original.apply(this, args);
      navigated();
      return result;
    };
  }
  window.addEventListener("popstate", navigated);

  // ── Helpers ────────────────────────────────────────────────────────────────
  function cleanUrl(raw: string): string {
    try {
      const u = new URL(raw, location.href);
      return `${u.origin}${u.pathname}${u.search ? "?…" : ""}`;
    } catch {
      return clip(raw.split(/[?#]/)[0] ?? "", 300);
    }
  }

  function describeArgs(args: unknown[]): string {
    return clip(args.map(describe).join(" "));
  }

  function describe(value: unknown): string {
    if (value instanceof Error) {
      const firstFrame = value.stack?.split("\n").find((l) => l.trim().startsWith("at "))?.trim();
      return `${value.name}: ${value.message}${firstFrame ? ` ${firstFrame}` : ""}`;
    }
    if (typeof value === "string") return value;
    if (value === undefined) return "undefined";
    try {
      return JSON.stringify(value)?.slice(0, 300) ?? String(value);
    } catch {
      return String(value);
    }
  }

  function clip(text: string, max = MAX_TEXT): string {
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
  }
})();
