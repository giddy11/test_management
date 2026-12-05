// src/shared/messages.ts
// Messages to the background service worker, and a typed way to send them.
import type { EvidenceTarget, GuideContext, RecorderEvent, RunContext } from "./types";

// The site the popup is asking Chrome to permit, so the background can turn
// recording on even if the popup closed while Chrome's prompt was up.
export const PENDING_SITE_KEY = "pendingSite";

export interface SiteStatus {
  pattern: string | null; // null: a page the extension can't record (chrome://, the Web Store, a file)
  enabled: boolean; // recording is on for this site
  counts: { errors: number; failedRequests: number; steps: number };
  replay: boolean; // a session replay is being kept on this tab
}

export type Message =
  | { type: "recorder:event"; event: RecorderEvent }
  | { type: "capture"; tabId?: number; guide?: GuideContext | null; run?: RunContext | null; evidenceFor?: EvidenceTarget | null; fullPage?: boolean }
  | { type: "capture:retake"; captureId: string; fullPage: boolean }
  | { type: "site:status"; tabId: number }
  | { type: "site:enable"; pattern: string; tabId?: number }
  | { type: "site:disable"; pattern: string }
  | { type: "sites:list" }
  | { type: "badge:refresh" }
  | { type: "auth:web" }
  | { type: "create:open"; kind: "feature" | "it"; selection?: string; url?: string; title?: string };

export type CaptureReply = { ok: true; captureId: string } | { ok: false; error: string };
export type RetakeReply = { ok: true; fullPage: boolean; note?: string } | { ok: false; error: string; needsPermission?: boolean };

export interface Replies {
  "recorder:event": void;
  capture: CaptureReply;
  "capture:retake": RetakeReply;
  "site:status": SiteStatus;
  "site:enable": { ok: boolean; error?: string };
  "site:disable": { ok: boolean };
  "sites:list": string[];
  "badge:refresh": void;
  "auth:web": { ok: boolean; error?: string };
  "create:open": void;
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
