// src/shared/settings.ts
// Which ServiceDesk4u the extension talks to: production, or a test
// environment (by default a server and web app running on this machine) —
// the same choice as the VS Code extension's servicedesk4u.environment.
// Sign-in is kept per API address (see auth.ts), so production and test never
// share a token.

export type EnvironmentName = "production" | "test";

// What the browser log keeps of a request's response: nothing, only the
// failed ones (4xx, 5xx), or every one.
export type ResponseBodies = "off" | "failed" | "all";

export interface Settings {
  environment: EnvironmentName;
  apiUrl: string;
  appUrl: string;
  testApiUrl: string;
  testAppUrl: string;
  replay: boolean; // keep a session replay on recorded sites
  replayMaskText: boolean; // hide all page text in replays, not just inputs
  responseBodies: ResponseBodies; // what the log keeps of each response
  notifications: boolean; // desktop notifications for new ServiceDesk4u notifications
  layoutWidths: number[]; // the widths the responsive layout check looks at, in CSS px
  layoutPhone: boolean; // ...checking the ones under PHONE_BELOW as a touch device that applies <meta name="viewport">
}

// The responsive layout check's widths, unless changed in Settings: a phone,
// a tablet in portrait, a small laptop or tablet in landscape, a common laptop.
export const LAYOUT_WIDTHS = [375, 768, 1024, 1366];
export const LAYOUT_MIN = 240;
export const LAYOUT_MAX = 3840;
export const LAYOUT_MAX_WIDTHS = 6;
// With phone emulation on, widths under this are phones and tablets.
export const PHONE_BELOW = 1024;

// Whole numbers within range, without repeats, narrowest first, at most
// LAYOUT_MAX_WIDTHS; the defaults if nothing's left.
export function cleanLayoutWidths(widths: unknown): number[] {
  const list = Array.isArray(widths) ? widths : [];
  const ok = [...new Set(list.map((w) => Math.round(Number(w))).filter((w) => Number.isFinite(w) && w >= LAYOUT_MIN && w <= LAYOUT_MAX))].sort((a, b) => a - b);
  return ok.length ? ok.slice(0, LAYOUT_MAX_WIDTHS) : [...LAYOUT_WIDTHS];
}

export interface Endpoints {
  environment: EnvironmentName;
  apiUrl: string;
  appUrl: string;
}

export const DEFAULT_SETTINGS: Settings = {
  environment: "production",
  apiUrl: "https://testmate-api-drd1.onrender.com",
  appUrl: "https://www.servicedesk4u.com",
  testApiUrl: "http://localhost:4000",
  testAppUrl: "http://localhost:5173",
  replay: true,
  replayMaskText: false,
  responseBodies: "all",
  notifications: true,
  layoutWidths: LAYOUT_WIDTHS,
  layoutPhone: false,
};

const KEY = "settings";

export const cleanUrl = (url: string | undefined, fallback: string) => (url?.trim() || fallback).replace(/\/+$/, "");

export async function getSettings(): Promise<Settings> {
  const stored = (await chrome.storage.local.get(KEY))[KEY] as Partial<Settings> | undefined;
  return { ...DEFAULT_SETTINGS, ...(stored ?? {}) };
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = { ...(await getSettings()), ...patch };
  await chrome.storage.local.set({ [KEY]: next });
  return next;
}

export function endpointsOf(s: Settings): Endpoints {
  return s.environment === "test"
    ? { environment: "test", apiUrl: cleanUrl(s.testApiUrl, DEFAULT_SETTINGS.testApiUrl), appUrl: cleanUrl(s.testAppUrl, DEFAULT_SETTINGS.testAppUrl) }
    : { environment: "production", apiUrl: cleanUrl(s.apiUrl, DEFAULT_SETTINGS.apiUrl), appUrl: cleanUrl(s.appUrl, DEFAULT_SETTINGS.appUrl) };
}

export async function endpoints(): Promise<Endpoints> {
  return endpointsOf(await getSettings());
}

export function onSettingsChanged(fn: () => void): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && KEY in changes) fn();
  });
}

// "https://staging.example.com/*" — a match pattern for a page's or server's
// site. Chrome's patterns don't carry a port, so this covers every port.
// Recording turned on for every site at once (one switch, Chrome's "all
// sites" access), kept in the site list like any other pattern.
export const EVERY_SITE = "<all_urls>";

export function sitePattern(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return `${u.protocol}//${u.hostname}/*`;
  } catch {
    return null;
  }
}
