// src/background/connect.ts
// Signing the extension in from the web app (manifest externally_connectable),
// two ways. In both, a session of the extension's own is accepted only from the
// configured app address, with a one-time state made here.
//
// Asked for, for people who use "Sign in with Google" and have no password to
// type into the popup:
// 1. The popup asks for it ("auth:web"). We make a state, remember it for 10
//    minutes and open <appUrl>/connect-extension?ext=<our id>&state=.
// 2. The web app signs the person in the usual way, asks them to confirm, gets
//    a session from POST /auth/extension-session and sends it here.
//
// By itself, when someone is already signed in on the website:
// 1. The web app says hello with the account's email.
// 2. If we're signed out (and not because the person signed the extension out),
//    we answer with a state; the app sends a session with it, as above.
// Signing out of the website signs out a session that arrived this way.
import { signOutWebsiteSession, signedOutByPerson, storeSession, storedEmail, storedTokens, websiteSession } from "../shared/api";
import { setGuestMode } from "../shared/guest";
import type { ConnectMessage, ExternalMessage, ExternalReply } from "../shared/messages";
import { endpoints } from "../shared/settings";
import { resetNotificationCursor } from "./notify";

const PENDING_KEY = "connect:pending";
const AUTO_KEY = "connect:auto";
const MAX_AGE_MS = 10 * 60 * 1000;
const AUTO_MAX_AGE_MS = 2 * 60 * 1000; // no person to wait for

interface Pending {
  state: string;
  apiUrl: string;
  appUrl: string;
  tabId: number | null;
  at: number;
}

const newState = () => [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");

export async function startWebSignIn(): Promise<{ ok: boolean; error?: string }> {
  const { apiUrl, appUrl } = await endpoints();
  const state = newState();
  const url = `${appUrl}/connect-extension?ext=${encodeURIComponent(chrome.runtime.id)}&state=${state}`;
  const tab = await chrome.tabs.create({ url });
  await chrome.storage.session.set({ [PENDING_KEY]: { state, apiUrl, appUrl, tabId: tab.id ?? null, at: Date.now() } satisfies Pending });
  return { ok: true };
}

export async function handleExternal(message: unknown, sender: chrome.runtime.MessageSender): Promise<ExternalReply> {
  const m = message as Partial<ExternalMessage> | null;
  if (m?.type === "servicedesk4u:connect") return connect(m, sender);
  if (m?.type === "servicedesk4u:hello") return hello(typeof m.email === "string" ? m.email : "", sender);
  if (m?.type === "servicedesk4u:signed-out") return websiteSignedOut(sender);
  return { ok: false, error: "Unknown message." };
}

// Only the ServiceDesk4u web app the extension is pointed at, with or without "www.".
function fromApp(sender: chrome.runtime.MessageSender, appUrl: string): boolean {
  const origin = sender.origin ?? (sender.url ? new URL(sender.url).origin : "");
  const bare = (o: string) => o.replace("://www.", "://");
  return Boolean(origin) && bare(origin) === bare(new URL(appUrl).origin);
}

const REFUSED: ExternalReply = { ok: false, error: "This page can't sign the extension in." };

// Whether a session from the website, for this account, is welcome: signed out
// (not by the person), or holding one the website gave for another account.
async function wants(apiUrl: string, email: string): Promise<boolean> {
  if (await signedOutByPerson(apiUrl)) return false;
  if (!(await storedTokens(apiUrl))) return true;
  return (await websiteSession(apiUrl)) && (await storedEmail(apiUrl))?.toLowerCase() !== email.toLowerCase();
}

async function hello(email: string, sender: chrome.runtime.MessageSender): Promise<ExternalReply> {
  const { apiUrl, appUrl } = await endpoints();
  if (!fromApp(sender, appUrl)) return REFUSED;
  if (!email || !(await wants(apiUrl, email))) return { ok: true, wanted: false };
  // Tabs that load together share one state.
  const kept = (await chrome.storage.session.get(AUTO_KEY))[AUTO_KEY] as Pending | undefined;
  const fresh = kept && kept.apiUrl === apiUrl && kept.appUrl === appUrl && Date.now() - kept.at < AUTO_MAX_AGE_MS;
  const pending: Pending = fresh ? kept : { state: newState(), apiUrl, appUrl, tabId: null, at: Date.now() };
  await chrome.storage.session.set({ [AUTO_KEY]: pending });
  return { ok: true, wanted: true, state: pending.state };
}

async function connect(m: Partial<ConnectMessage>, sender: chrome.runtime.MessageSender): Promise<ExternalReply> {
  const stored = await chrome.storage.session.get([PENDING_KEY, AUTO_KEY]);
  const auto = stored[AUTO_KEY] as Pending | undefined;
  const automatic = Boolean(auto && auto.state === m.state);
  const pending = automatic ? auto : (stored[PENDING_KEY] as Pending | undefined);

  if (!pending || Date.now() - pending.at > (automatic ? AUTO_MAX_AGE_MS : MAX_AGE_MS)) return { ok: false, error: "This sign-in link has expired. Start again from the extension." };
  if (!fromApp(sender, pending.appUrl)) return REFUSED;
  if (typeof m.state !== "string" || m.state !== pending.state) return { ok: false, error: "This sign-in link doesn't match. Start again from the extension." };
  if (typeof m.tokens?.accessToken !== "string" || typeof m.tokens.refreshToken !== "string") return { ok: false, error: "No session was sent." };
  const email = typeof m.email === "string" ? m.email : "";
  // They may have signed in or out in the popup since the hello.
  if (automatic && !(await wants(pending.apiUrl, email))) return { ok: false, error: "Not needed any more." };

  await chrome.storage.session.remove(automatic ? AUTO_KEY : PENDING_KEY);
  await storeSession(pending.apiUrl, { accessToken: m.tokens.accessToken, refreshToken: m.tokens.refreshToken }, email, automatic);
  await setGuestMode("team");
  await resetNotificationCursor();
  // The tab we opened for it: let it show "Connected" before it goes. Never a
  // tab the person was using.
  const tabId = automatic ? null : (sender.tab?.id ?? pending.tabId);
  if (tabId !== null && tabId !== undefined) setTimeout(() => void chrome.tabs.remove(tabId).catch(() => undefined), 2500);
  return { ok: true };
}

async function websiteSignedOut(sender: chrome.runtime.MessageSender): Promise<ExternalReply> {
  const { apiUrl, appUrl } = await endpoints();
  if (!fromApp(sender, appUrl)) return REFUSED;
  await chrome.storage.session.remove(AUTO_KEY);
  await signOutWebsiteSession(apiUrl);
  return { ok: true };
}
