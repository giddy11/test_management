// lib/extensionBridge.ts — talking to the ServiceDesk4u browser extension
// (Chrome or Edge) from the web app. The extension's side is
// chrome-extension/src/background/connect.ts.
import { AuthEndpoints } from "@/endpoints/auth.endpoints"

type ChromeRuntime = {
  sendMessage: (extensionId: string, message: unknown, callback: (reply: unknown) => void) => void
  lastError?: { message?: string }
}

export type ExtensionReply = { ok?: boolean; error?: string; wanted?: boolean; state?: string }

// Comma-separated ids of the published extension — the Chrome Web Store and
// Edge Add-ons each give it a different id, so list both (and a developer's
// unpacked one). Unset: nothing is signed in by itself (a session handed over
// without a click only goes to an extension named here), and the
// /connect-extension page accepts any id.
export const EXTENSION_IDS = ((import.meta.env.VITE_CHROME_EXTENSION_IDS as string | undefined) ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean)

// Only there when an installed extension lets this site talk to it.
export function chromeRuntime(): ChromeRuntime | null {
  const c = (window as unknown as { chrome?: { runtime?: ChromeRuntime } }).chrome
  return c?.runtime?.sendMessage ? c.runtime : null
}

// The extension's answer, or null when it isn't there (not installed, turned off).
export function askExtension(extensionId: string, message: unknown): Promise<ExtensionReply | null> {
  const runtime = chromeRuntime()
  if (!runtime) return Promise.resolve(null)
  return new Promise((resolve) => {
    const timeout = window.setTimeout(() => resolve(null), 5000)
    try {
      runtime.sendMessage(extensionId, message, (reply) => {
        window.clearTimeout(timeout)
        // Reading lastError tells the browser the failure was expected.
        resolve(runtime.lastError ? null : ((reply as ExtensionReply | undefined) ?? null))
      })
    } catch {
      window.clearTimeout(timeout)
      resolve(null)
    }
  })
}

const connecting = new Map<string, Promise<boolean>>()

// Signs the extension in as the account signed in here, if it wants that: it
// says no when it's already signed in, or the person signed it out. Only then is
// a session asked of the API. True when one was handed over just now.
export function connectExtensions(email: string): Promise<boolean> {
  let running = connecting.get(email)
  if (!running) {
    running = handOver(email).finally(() => connecting.delete(email))
    connecting.set(email, running)
  }
  return running
}

async function handOver(email: string): Promise<boolean> {
  let connected = false
  for (const id of EXTENSION_IDS) {
    const hello = await askExtension(id, { type: "servicedesk4u:hello", email })
    if (!hello?.wanted || !hello.state) continue
    const res = await AuthEndpoints.extensionSession().catch(() => null)
    if (!res?.success || !res.data) continue
    const { accessToken, refreshToken } = res.data.tokens
    const reply = await askExtension(id, {
      type: "servicedesk4u:connect",
      state: hello.state,
      tokens: { accessToken, refreshToken },
      email,
    })
    connected = Boolean(reply?.ok) || connected
  }
  return connected
}

// Signing out here also signs out an extension that was signed in by itself.
export function tellExtensionsSignedOut(): void {
  for (const id of EXTENSION_IDS) void askExtension(id, { type: "servicedesk4u:signed-out" })
}
