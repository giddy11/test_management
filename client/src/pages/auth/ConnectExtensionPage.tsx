// pages/auth/ConnectExtensionPage.tsx — /connect-extension?ext=<id>&state=<s>
// Connects the ServiceDesk4u browser extension (Chrome or Edge) to the signed-in account. The
// extension opens this page (its "Sign in with the ServiceDesk4u website"
// button) because people who sign in with Google have no password to type into
// it. After an explicit click, this asks the API for a session of the
// extension's own and hands it over with chrome.runtime.sendMessage — the
// extension only accepts it from this site (manifest externally_connectable),
// with the one-time state it made, within 10 minutes.
import { useState } from "react"
import { useSearchParams } from "react-router-dom"
import { Button } from "@/components/ui/button"
import { AuthShell } from "@/components/auth/AuthShell"
import { useAuth } from "@/contexts/AuthContext"
import { AuthEndpoints } from "@/endpoints/auth.endpoints"
import { chromeRuntime, EXTENSION_IDS } from "@/lib/extensionBridge"
import { ApiError } from "@/transport/http"

export default function ConnectExtensionPage() {
  const { user } = useAuth()
  const [params] = useSearchParams()
  const ext = params.get("ext") ?? ""
  const state = params.get("state") ?? ""
  const [status, setStatus] = useState<"idle" | "working" | "done" | "error">("idle")
  const [error, setError] = useState("")

  const validLink = /^[a-p]{32}$/.test(ext) && /^[0-9a-f]{32,128}$/.test(state)
  // No ids listed: any is accepted here — the extension still has to have
  // started this flow itself, with its own one-time state.
  const allowed = !EXTENSION_IDS.length || EXTENSION_IDS.includes(ext)

  const connect = async () => {
    const runtime = chromeRuntime()
    if (!runtime) {
      setStatus("error")
      setError("Open this page in Chrome or Edge, with the ServiceDesk4u extension installed.")
      return
    }
    setStatus("working")
    try {
      const res = await AuthEndpoints.extensionSession()
      if (!res.success || !res.data) throw new Error(res.message)
      const { accessToken, refreshToken } = res.data.tokens
      runtime.sendMessage(
        ext,
        { type: "servicedesk4u:connect", state, tokens: { accessToken, refreshToken }, email: user?.email ?? "" },
        (reply) => {
          const r = reply as { ok?: boolean; error?: string } | undefined
          if (runtime.lastError || !r) {
            setStatus("error")
            setError("Couldn't reach the extension. Check it's installed and turned on, then start again from the extension.")
          } else if (!r.ok) {
            setStatus("error")
            setError(r.error ?? "The extension didn't accept the connection.")
          } else {
            setStatus("done")
          }
        }
      )
    } catch (e) {
      setStatus("error")
      setError(e instanceof ApiError || e instanceof Error ? e.message : "Couldn't connect the extension.")
    }
  }

  if (!validLink) {
    return (
      <AuthShell title="Connect the browser extension" description="This link isn't valid.">
        <p className="text-center text-sm text-muted-foreground">
          Start again from the extension: click its icon, then “Sign in with the ServiceDesk4u website”.
        </p>
      </AuthShell>
    )
  }

  // A real link from a copy of the extension this site doesn't list: usually a
  // team build loaded with "Load unpacked", whose id differs from the store's.
  if (!allowed) {
    return (
      <AuthShell title="Connect the browser extension" description="This copy of the extension isn't one this site accepts.">
        <div className="grid gap-3 text-center text-sm text-muted-foreground">
          <p>
            Its id is <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground select-all">{ext}</code>. It's
            probably a test build rather than the one from the Chrome Web Store or Edge Add-ons.
          </p>
          <p>
            Ask whoever manages this site to add that id to its list of extension ids (VITE_CHROME_EXTENSION_IDS), or sign in
            from the extension with your email and password instead.
          </p>
        </div>
      </AuthShell>
    )
  }

  if (status === "done") {
    return (
      <AuthShell title="Extension connected" description="You can close this tab.">
        <p className="text-center text-4xl" aria-hidden>
          ✅
        </p>
        <p className="mt-2 text-center text-sm text-muted-foreground">
          The ServiceDesk4u extension is signed in as <span className="font-medium">{user?.email}</span>.
        </p>
      </AuthShell>
    )
  }

  return (
    <AuthShell
      title="Connect the browser extension"
      description={
        <>
          Sign the ServiceDesk4u extension in as <span className="font-medium">{user?.email}</span>?
        </>
      }
    >
      <div className="grid gap-4">
        <p className="text-sm text-muted-foreground">
          It will be able to report bugs, retest fixes, answer your tickets and raise requests as you. You can sign it out
          any time from its toolbar icon.
        </p>
        {status === "error" && (
          <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
            {error}
          </p>
        )}
        <Button className="w-full" onClick={connect} disabled={status === "working"} data-cy="connect-extension">
          {status === "working" ? "Connecting…" : "Connect"}
        </Button>
        <p className="text-center text-xs text-muted-foreground">Didn't ask for this? Just close this tab.</p>
      </div>
    </AuthShell>
  )
}
