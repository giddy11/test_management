// src/shared/messages.ts
// Messages to the background service worker, and a typed way to send them.
import type { GuideContext, RecorderEvent } from "./types";

// The site the popup is asking Chrome to permit, so the background can turn
// recording on even if the popup closed while Chrome's prompt was up.
export const PENDING_SITE_KEY = "pendingSite";

export interface SiteStatus {
  pattern: string | null; // null: a page the extension can't record (chrome://, the Web Store, a file)
  enabled: boolean; // recording is on for this site
  counts: { errors: number; failedRequests: number; steps: number };
}

export type Message =
  | { type: "recorder:event"; event: RecorderEvent }
  | { type: "capture"; tabId?: number; guide?: GuideContext | null }
  | { type: "site:status"; tabId: number }
  | { type: "site:enable"; pattern: string; tabId?: number }
  | { type: "site:disable"; pattern: string }
  | { type: "sites:list" }
  | { type: "badge:refresh" };

export type CaptureReply = { ok: true; captureId: string } | { ok: false; error: string };

export interface Replies {
  "recorder:event": void;
  capture: CaptureReply;
  "site:status": SiteStatus;
  "site:enable": { ok: boolean; error?: string };
  "site:disable": { ok: boolean };
  "sites:list": string[];
  "badge:refresh": void;
}

export function send<M extends Message>(message: M): Promise<Replies[M["type"]]> {
  return chrome.runtime.sendMessage(message);
}
