// src/background/connect.ts
// Signing in through the web app, for people who use "Sign in with Google"
// and have no ServiceDesk4u password to type into the popup.
//
// 1. The popup asks for it ("auth:web"). We make a one-time state, remember
//    it for 10 minutes and open <appUrl>/connect-extension?ext=<our id>&state=.
// 2. The web app signs the person in the usual way (Google included), asks
//    them to confirm, gets a session of the extension's own from
//    POST /auth/extension-session and sends it here with
//    chrome.runtime.sendMessage(<our id>, ...) (manifest externally_connectable).
// 3. We accept it only from the configured app address, with the state we
//    made, then store it as if they had signed in from the popup.
import type { ConnectMessage } from "../shared/messages";
import { endpoints } from "../shared/settings";
import { resetNotificationCursor } from "./notify";

const PENDING_KEY = "connect:pending";
const MAX_AGE_MS = 10 * 60 * 1000;

interface Pending {
  state: string;
  apiUrl: string;
  appUrl: string;
  tabId: number | null;
  at: number;
}

export async function startWebSignIn(): Promise<{ ok: boolean; error?: string }> {
  const { apiUrl, appUrl } = await endpoints();
  const state = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const url = `${appUrl}/connect-extension?ext=${encodeURIComponent(chrome.runtime.id)}&state=${state}`;
  const tab = await chrome.tabs.create({ url });
  await chrome.storage.session.set({ [PENDING_KEY]: { state, apiUrl, appUrl, tabId: tab.id ?? null, at: Date.now() } satisfies Pending });
  return { ok: true };
}

export async function handleExternal(message: unknown, sender: chrome.runtime.MessageSender): Promise<{ ok: boolean; error?: string }> {
  const m = message as Partial<ConnectMessage> | null;
  if (!m || m.type !== "servicedesk4u:connect") return { ok: false, error: "Unknown message." };

  const pending = (await chrome.storage.session.get(PENDING_KEY))[PENDING_KEY] as Pending | undefined;
  if (!pending || Date.now() - pending.at > MAX_AGE_MS) return { ok: false, error: "This sign-in link has expired. Start again from the extension." };
  // Only the ServiceDesk4u web app the extension is pointed at may sign it in.
  const origin = sender.origin ?? (sender.url ? new URL(sender.url).origin : "");
  if (origin !== new URL(pending.appUrl).origin) return { ok: false, error: "This page can't sign the extension in." };
  if (typeof m.state !== "string" || m.state !== pending.state) return { ok: false, error: "This sign-in link doesn't match. Start again from the extension." };
  if (typeof m.tokens?.accessToken !== "string" || typeof m.tokens.refreshToken !== "string") return { ok: false, error: "No session was sent." };

  await chrome.storage.session.remove(PENDING_KEY);
  // Same keys as api.ts signIn().
  await chrome.storage.local.set({
    [`tokens:${pending.apiUrl}`]: { accessToken: m.tokens.accessToken, refreshToken: m.tokens.refreshToken },
    [`email:${pending.apiUrl}`]: typeof m.email === "string" ? m.email : "",
  });
  await resetNotificationCursor();
  // Let the page show "Connected" before it goes.
  const tabId = sender.tab?.id ?? pending.tabId;
  if (tabId !== null && tabId !== undefined) setTimeout(() => void chrome.tabs.remove(tabId).catch(() => undefined), 2500);
  return { ok: true };
}
