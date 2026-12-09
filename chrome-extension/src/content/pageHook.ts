// src/content/pageHook.ts
// Runs in the page's own JavaScript world (world: "MAIN"), at document_start,
// only on sites where the user turned recording on. It watches what the
// extension's isolated world can't see:
//   - console.error / console.warn, uncaught errors, unhandled rejections,
//     with an Error's first stack frames (addresses without their query
//     string), for "Explain" in the developer inspector
//   - fetch and XMLHttpRequest: method, address (query string and fragment
//     removed), status and timing. Never headers or cookies.
//     A short copy of what was sent and of the response, with secret-looking
//     values hidden (redact.ts), only when Settings → Request and response
//     copies asks for it (every request by default). Nothing sent to sign-in,
//     password or verification addresses is kept.
//   - single-page-app navigation (history.pushState / replaceState / popstate)
//   - for a click in a React or Vue app, the handler, the components and where
//     the element is written in the source (clickTrace.ts): names and file
//     locations only, never props, state or text
//   - what each click did in the 1.5 s after it (clickEffects.ts): which
//     listener took it, how much of the page changed, the address, storage
//     writes and re-renders; counts and paths only
// Each event is handed to recorder.ts as a JSON string on a window event; the
// recorder passes it to the background, which keeps the last few minutes.
// Nothing here changes what the page does: every wrapper calls the original.
//
// It also keeps the session replay (rrweb): the page's DOM and every change
// to it, mouse moves, clicks and scrolls. It runs here rather than in the
// isolated world because CSS-in-JS libraries style pages through the page's
// own CSSOM calls, which only this world sees. Every input's value is masked;
// with "hide page text" on, all text is too. The events are streamed to the
// background every couple of seconds, which keeps them for the tab until a bug
// is reported, so the replay covers everything since recording was turned on.
import { record } from "rrweb";
import type { eventWithTime } from "@rrweb/types";
import type { RecorderEvent } from "../shared/types";
import type { ResponseBodies } from "../shared/settings";
import { REPLAY_CHUNK, REPLAY_CONFIG, REPLAY_HELLO, REPLAY_REQUEST, REPLAY_RESPONSE, encodeChunk, type ReplayChunk, type ReplayConfig } from "./bridge";
import { traceClick } from "./clickTrace";
import { quietly, watchClickEffects } from "./clickEffects";
import { AUTH_PATH, BODY_READ_LIMIT, BODY_TYPES, PRIVATE_REQUEST_PATH, formFields, shapeBody, shapeRequest } from "./redact";

const EVENT = "__servicedesk4u_recorder";
const MAX_TEXT = 600;
const MAX_WITH_STACK = 2000; // a message with an Error's stack frames under it
const MAX_FRAMES = 8;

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
  // Proxy `apply` traps intercept console.error / console.warn without putting a
  // chrome-extension:// JS frame on the stack when forwarding to the native
  // console method — otherwise Chrome's extension manager blames the extension
  // in `chrome://extensions → Errors` for every error the recorded page logs,
  // and DevTools points to pageHook.js instead of the page's own caller line.
  for (const level of ["error", "warn"] as const) {
    const original = console[level];
    if (typeof original !== "function") continue;
    console[level] = new Proxy(original, {
      apply(target, thisArg, args: unknown[]) {
        emit({ kind: "console", level, message: describeArgs(args), t: Date.now(), url: here() });
        return Reflect.apply(target, thisArg, args);
      },
    });
  }

  window.addEventListener("error", (e) => {
    if (!(e instanceof ErrorEvent)) return; // a failed image or script load: the network log has it
    const text = e.error ? describe(e.error) : e.message;
    // Where it was thrown, when the error has no stack frames of its own.
    const where = e.filename && !text.includes("\n") ? ` (${cleanUrl(e.filename)}:${e.lineno}:${e.colno})` : "";
    emit({ kind: "console", level: "exception", message: clip(`${text}${where}`, MAX_WITH_STACK), t: Date.now(), url: here() });
  });

  window.addEventListener("unhandledrejection", (e) => {
    emit({ kind: "console", level: "rejection", message: clip(`Unhandled promise rejection: ${describe(e.reason)}`, MAX_WITH_STACK), t: Date.now(), url: here() });
  });

  // ── Network ────────────────────────────────────────────────────────────────
  // What the log keeps of a request and its response (Settings → Request and
  // response copies). "off" until the recorder says otherwise, so "off" is
  // never wrong, even at page start.
  let bodies: ResponseBodies = "off";

  const originalFetch = window.fetch;
  window.fetch = function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
    const started = performance.now();
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const url = cleanUrl(input instanceof Request ? input.url : String(input));
    // Taken before the request goes: afterwards a Request's body is used up,
    // and the page may have changed what it passed.
    const sent = sentCopy(method, init?.body, input);
    const promise = originalFetch.call(this, input, init);
    promise.then(
      async (res) => {
        const entry = { kind: "network" as const, method, url, status: res.status, ms: Math.round(performance.now() - started), t: Date.now() };
        // Our own copies, read after the page has its answer: the page's
        // promise doesn't wait for this.
        const request = await readSent(sent, res.status, url);
        const response = wantsBody(res.status, url) ? await readFetchBody(res).catch(() => undefined) : undefined;
        emit({ ...entry, ...request, ...response });
      },
      async (err: unknown) => {
        const entry = { kind: "network" as const, method, url, status: 0, ms: Math.round(performance.now() - started), t: Date.now(), error: clip(describe(err), 200) };
        emit({ ...entry, ...(await readSent(sent, 0, url)) });
      }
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
      const sent = sentCopy(info.method, body);
      this.addEventListener("loadend", () => {
        const entry = {
          kind: "network" as const,
          method: info.method,
          url: info.url,
          status: this.status,
          ms: Math.round(performance.now() - info.started),
          t: Date.now(),
          ...(this.status === 0 ? { error: "No response (network error, blocked or cancelled)" } : {}),
          ...(wantsBody(this.status, info.url) ? readXhrBody(this) : {}),
        };
        // The answer was read just now: this object can be opened and sent again.
        if (sent) void readSent(sent, entry.status, entry.url).then((request) => emit({ ...entry, ...request }));
        else emit(entry);
      });
    }
    return originalSend.call(this, body);
  };

  // ── Request bodies ─────────────────────────────────────────────────────────
  // What the page sent: text, form fields and JSON. Files and other binary data
  // are only named with their size. The hiding and cutting is in redact.ts.
  type Sent = () => string | Record<string, unknown> | undefined | Promise<string | undefined>;

  function sentCopy(method: string, body: unknown, input?: unknown): Sent | undefined {
    if (bodies === "off" || method === "GET" || method === "HEAD") return undefined;
    try {
      if (body === undefined || body === null) {
        // fetch(new Request(url, { body })): read our own clone of it.
        if (!(input instanceof Request) || !input.body) return undefined;
        if (!BODY_TYPES.test(input.headers.get("content-type") ?? "")) return () => "[a body that isn't text]";
        const copy = input.clone();
        return () => copy.text();
      }
      if (typeof body === "string") return () => body;
      if (body instanceof URLSearchParams) {
        const fields = formFields(body);
        return () => fields;
      }
      if (body instanceof FormData) {
        const fields = formFields([...body].map(([k, v]): [string, string] => [k, typeof v === "string" ? v : `[file: ${v.name}, ${v.size} bytes]`]));
        return () => fields;
      }
      if (body instanceof Blob) return BODY_TYPES.test(body.type) && body.size <= 1_000_000 ? () => body.text() : () => `[${body.type || "binary"} data, ${body.size} bytes]`;
      if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
        const bytes = body.byteLength;
        return () => `[binary data, ${bytes} bytes]`;
      }
    } catch {
      /* never break the page */
    }
    return undefined;
  }

  async function readSent(sent: Sent | undefined, status: number, url: string): Promise<{ request?: string; requestCut?: true }> {
    if (!sent || bodies === "off" || (bodies === "failed" && status > 0 && status < 400)) return {};
    try {
      if (PRIVATE_REQUEST_PATH.test(pathOf(url))) return {};
      const body = await sent();
      return (body === undefined ? undefined : shapeRequest(body)) ?? {};
    } catch {
      return {};
    }
  }

  function pathOf(url: string): string {
    try {
      return new URL(url, location.href).pathname;
    } catch {
      return url;
    }
  }

  // ── Response bodies ────────────────────────────────────────────────────────
  // A short copy of what the server answered, like the Response tab in the
  // browser's own inspector, for the requests the setting asks for. Only text
  // types; values of fields named like a password or token are hidden before
  // anything leaves this page; and the tester sees the whole log before it's
  // attached to anything. The hiding and cutting is in redact.ts.
  function wantsBody(status: number, url: string): boolean {
    if (bodies === "off" || status === 0) return false;
    if (status >= 400) return true;
    // A successful answer from a sign-in or token endpoint is the secret itself.
    return bodies === "all" && !AUTH_PATH.test(pathOf(url));
  }

  async function readFetchBody(res: Response): Promise<{ response: string; responseCut?: true } | undefined> {
    const type = res.headers.get("content-type") ?? "";
    if (!BODY_TYPES.test(type) || Number(res.headers.get("content-length") ?? 0) > 5_000_000) return undefined;
    const reader = res.clone().body?.getReader();
    if (!reader) return undefined;
    const decoder = new TextDecoder();
    let text = "";
    let more = false;
    // A slow or endless body: keep what's arrived after three seconds.
    const timer = setTimeout(() => {
      more = true;
      void reader.cancel().catch(() => undefined);
    }, 3000);
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        text += decoder.decode(part.value, { stream: true });
        if (text.length >= BODY_READ_LIMIT) {
          more = true;
          break;
        }
      }
    } finally {
      clearTimeout(timer);
      void reader.cancel().catch(() => undefined); // only our copy of the stream: the page's is untouched
    }
    return shapeBody(text, res.status, more);
  }

  function readXhrBody(xhr: XMLHttpRequest): { response: string; responseCut?: true } | Record<string, never> {
    try {
      if (!BODY_TYPES.test(xhr.getResponseHeader("content-type") ?? "")) return {};
      const text = xhr.responseType === "" || xhr.responseType === "text" ? xhr.responseText : xhr.responseType === "json" ? JSON.stringify(xhr.response) : "";
      return text ? (shapeBody(text.slice(0, BODY_READ_LIMIT), xhr.status, text.length > BODY_READ_LIMIT) ?? {}) : {};
    } catch {
      return {};
    }
  }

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

  // ── What's behind a click (React and Vue apps) ─────────────────────────────
  // On the window, in the capture phase: before the recorder's listener on the
  // document writes the click step, so it can add this to it (clickTrace.ts).
  // Then what the click did, 1.5 s later (clickEffects.ts): the recorder adds it to the step too.
  const clicks = watchClickEffects((t, effects) => emit({ kind: "effects", t, effects }));
  quietly(() =>
    window.addEventListener(
      "click",
      (e) => {
        const t = Date.now();
        const trace = traceClick(e.target);
        emit({ kind: "trace", t, ...(trace ? { trace } : {}) });
        clicks.onClick(e, t, Boolean(trace?.handler));
      },
      true
    )
  );

  // ── Session replay ─────────────────────────────────────────────────────────
  // Not kept here: the events go to the recorder every couple of seconds, and
  // the background stores them for the tab (background/replayStore.ts), so the
  // replay outlives this page and covers everything since recording was turned
  // on. A fresh full snapshot starts a new segment every two minutes, so the
  // store can drop the oldest segment whole and the rest still begins with a
  // snapshot.
  let pending: eventWithTime[] = [];
  let segment = 0; // the timestamp of the segment's first event
  let stopReplay: (() => void) | undefined;
  let flushTimer: ReturnType<typeof setInterval> | undefined;
  const FLUSH_MS = 2000;

  // The events not yet sent, as a chunk; nothing if there are none.
  const takePending = (): ReplayChunk | null => {
    if (!pending.length) return null;
    const events = pending;
    pending = [];
    try {
      return { seg: segment, t0: events[0]!.timestamp, t1: events[events.length - 1]!.timestamp, n: events.length, json: JSON.stringify(events) };
    } catch {
      return null; // never break the page over a replay
    }
  };

  const flush = () => {
    const chunk = takePending();
    if (chunk) window.dispatchEvent(new CustomEvent(REPLAY_CHUNK, { detail: encodeChunk(chunk) }));
  };

  const startReplay = (cfg: ReplayConfig) => {
    pending = [];
    segment = 0;
    flushTimer = setInterval(flush, FLUSH_MS);
    // quietly: the replay's own listeners on the document aren't the page's (clickEffects.ts).
    stopReplay = quietly(() =>
      record({
        emit(event, isCheckout) {
          // A new segment: what came before belongs to the old one.
          if (isCheckout || !segment) {
            flush();
            segment = event.timestamp;
          }
          pending.push(event);
        },
        checkoutEveryNms: 120_000,
        maskAllInputs: true,
        maskTextSelector: cfg.maskText ? "*" : undefined,
        blockSelector: "[data-servicedesk4u-block]",
        slimDOMOptions: true,
        inlineStylesheet: true,
        recordCanvas: false,
        collectFonts: false,
        sampling: { mousemove: 60, scroll: 150, input: "last" },
        errorHandler: () => true, // a recording problem must never break the page
      })
    ) ?? undefined;
  };

  window.addEventListener(REPLAY_CONFIG, (e) => {
    const detail = (e as CustomEvent).detail;
    if (typeof detail !== "string") return;
    let cfg: ReplayConfig;
    try {
      cfg = JSON.parse(detail) as ReplayConfig;
    } catch {
      return;
    }
    bodies = cfg.bodies ?? "off";
    if (cfg.replay && !stopReplay) startReplay(cfg);
    else if (!cfg.replay && stopReplay) {
      stopReplay();
      stopReplay = undefined;
      clearInterval(flushTimer);
      pending = [];
    }
  });

  // The page is going away or being put aside: send what's left now.
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush();
  });

  // A report is being made: hand over what hasn't been sent yet. Answered as
  // "nonce\n" + the chunk (see encodeChunk), or just "nonce\n" when there's none.
  window.addEventListener(REPLAY_REQUEST, (e) => {
    const nonce = (e as CustomEvent).detail;
    if (typeof nonce !== "string") return;
    const chunk = takePending();
    window.dispatchEvent(new CustomEvent(REPLAY_RESPONSE, { detail: `${nonce}\n${chunk ? encodeChunk(chunk) : ""}` }));
  });

  window.dispatchEvent(new CustomEvent(REPLAY_HELLO));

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
    return clip(args.map(describe).join(" "), args.some((a) => a instanceof Error) ? MAX_WITH_STACK : MAX_TEXT);
  }

  // An Error as its name and message, with its first stack frames under it
  // ("    at fn (https://app/src/a.tsx?…:12:5)"): where to start looking.
  function describe(value: unknown): string {
    if (value instanceof Error) {
      const frames = (value.stack ?? "")
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l.startsWith("at ") || /^[^\s@]*@\S+:\d+:\d+$/.test(l))
        .slice(0, MAX_FRAMES)
        .map((l) => l.replace(/[?#][^\s()]*?(?=:\d+(?::\d+)?\)?$)/, "?…"));
      return `${value.name}: ${value.message}${frames.length ? `\n    ${frames.join("\n    ")}` : ""}`;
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
