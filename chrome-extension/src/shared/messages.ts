// src/shared/messages.ts
// Messages to the background service worker, and a typed way to send them.
import type { ReplayChunk } from "../content/bridge";
import type { EvidenceTarget, GuideContext, RecorderEvent, RunContext, SessionNoteKind } from "./types";

// The site the popup is asking Chrome to permit, so the background can turn
// recording on even if the popup closed while Chrome's prompt was up.
export const PENDING_SITE_KEY = "pendingSite";

export interface SiteStatus {
  pattern: string | null; // null: a page the extension can't record (chrome://, the Web Store, a file)
  enabled: boolean; // recording is on for this site
  everywhere: boolean; // ...because it's on for every site
  counts: { errors: number; failedRequests: number; steps: number };
  lastError?: string; // the latest console error's message (first line), so the popup says what it was and not only how many
  replay: boolean; // a session replay is being kept on this tab
  replaySeconds: number; // how much of it, from the first moment kept to the last (0: none yet)
}

// A press of the mouse on a page being recorded as a flow video, as
// content/clickShot.ts reports it. The background takes the picture.
export interface ClickShotInput {
  t: number; // when, epoch ms (the clock the video's start is on)
  x: number; // the pointer in the page's window, CSS pixels
  y: number;
  vw: number; // the window's size, so x and y can be told as a fraction of the picture
  vh: number;
  label: string; // Click “New project”
  url: string;
  title: string;
}

export type Message =
  | { type: "recorder:event"; event: RecorderEvent }
  | { type: "clickshot:click"; click: ClickShotInput }
  | { type: "replay:chunk"; chunk: ReplayChunk } // a batch of replay events from the page, to keep for the tab
  | { type: "capture"; tabId?: number; guide?: GuideContext | null; run?: RunContext | null; evidenceFor?: EvidenceTarget | null; fullPage?: boolean }
  | { type: "capture:retake"; captureId: string; fullPage: boolean }
  | { type: "site:status"; tabId: number }
  | { type: "log:clear"; tabId: number } // the developer inspector's "Clear"
  | { type: "site:enable"; pattern: string; tabId?: number }
  | { type: "site:disable"; pattern: string }
  | { type: "sites:list" }
  | { type: "badge:refresh" }
  | { type: "auth:web" }
  | { type: "create:open"; kind: "feature" | "it"; selection?: string; url?: string; title?: string }
  | { type: "a11y:scan"; tabId?: number }
  | { type: "layout:check"; tabId?: number }
  | { type: "layout:recheck"; scanId: string; width: number } // from layout.html: check one width again
  | { type: "layout:show"; tabId: number; width: number; phone: boolean; selector: string } // from layout.html: show an element at that width
  | { type: "flow:start"; tabId?: number }
  | { type: "flow:stop" }
  | { type: "flow:discard" }
  | { type: "flow:check"; kind: "expectText" | "expectUrl"; value: string }
  | { type: "flow:query" } // from the recorder: is this tab recording a flow?
  | { type: "explore:start"; charter: string; timeboxMin: number; projectId: string | null; autoShots: boolean; windowId: number }
  | { type: "explore:note"; kind: SessionNoteKind; text: string; shot?: boolean }
  | { type: "explore:shot" }
  | { type: "explore:end" }
  | { type: "explore:discard" };

export type CaptureReply = { ok: true; captureId: string } | { ok: false; error: string };
export type RetakeReply = { ok: true; fullPage: boolean; note?: string } | { ok: false; error: string; needsPermission?: boolean };

export interface Replies {
  "recorder:event": void;
  "clickshot:click": { active: boolean }; // false: nothing is being recorded, the page's script can stop
  "replay:chunk": void;
  capture: CaptureReply;
  "capture:retake": RetakeReply;
  "site:status": SiteStatus;
  "log:clear": void;
  "site:enable": { ok: boolean; error?: string };
  "site:disable": { ok: boolean };
  "sites:list": string[];
  "badge:refresh": void;
  "auth:web": { ok: boolean; error?: string };
  "create:open": void;
  "a11y:scan": { ok: true; scanId: string } | { ok: false; error: string; needsPermission?: boolean };
  "layout:check": { ok: true; scanId: string } | { ok: false; error: string };
  "layout:recheck": { ok: boolean; error?: string };
  "layout:show": { ok: boolean; error?: string };
  "flow:start": { ok: true } | { ok: false; error: string; needsSite?: string };
  "flow:stop": { ok: true; flowId: string } | { ok: false; error: string };
  "flow:discard": void;
  "flow:check": { ok: boolean; error?: string };
  "flow:query": { on: boolean };
  "explore:start": { ok: boolean; error?: string; sessionId?: string };
  "explore:note": { ok: boolean; shot: boolean; error?: string };
  "explore:shot": { ok: boolean; error?: string };
  "explore:end": { ok: true; sessionId: string } | { ok: false; error: string };
  "explore:discard": void;
}

export function send<M extends Message>(message: M): Promise<Replies[M["type"]]> {
  return chrome.runtime.sendMessage(message);
}

// The web app's /connect-extension page hands the extension a session of its
// own with this (externally_connectable).
export interface ConnectMessage {
  type: "servicedesk4u:connect";
  state: string;
  tokens: { accessToken: string; refreshToken: string };
  email: string;
}

// Everything the web app sends (background/connect.ts). "hello": signed in as
// this account, do you want a session? "signed-out": the website was signed out.
export type ExternalMessage = ConnectMessage | { type: "servicedesk4u:hello"; email: string } | { type: "servicedesk4u:signed-out" };

export interface ExternalReply {
  ok: boolean;
  error?: string;
  wanted?: boolean; // to "hello"
  state?: string; // send it back with the session
}
