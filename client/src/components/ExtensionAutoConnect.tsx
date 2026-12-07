// components/ExtensionAutoConnect.tsx — signs the browser extension in as
// whoever is signed in here, without them doing anything (lib/extensionBridge).
// Runs when the app is opened or reloaded, and after signing in.
import { useEffect } from "react"
import { useLocation } from "react-router-dom"
import { toast } from "sonner"
import { useAuth } from "@/contexts/AuthContext"
import { connectExtensions } from "@/lib/extensionBridge"

export function ExtensionAutoConnect() {
  const { realUser } = useAuth()
  const { pathname } = useLocation()
  const email = realUser?.isEmailVerified ? realUser.email : null
  // That page asks the person first; don't answer for them.
  const asking = pathname === "/connect-extension"

  useEffect(() => {
    if (!email || asking) return
    void connectExtensions(email).then((connected) => {
      // One id, so a second run of this effect doesn't show it twice.
      if (connected) toast.success(`Browser extension signed in as ${email}`, { id: "extension-signed-in" })
    })
  }, [email, asking])

  return null
}
