// components/pwa/PwaAutoUpdate.tsx — keeps open tabs on the latest deploy
// without anyone having to refresh. The service worker downloads a new version
// in the background, and it is switched to on the user's next move to another
// page: what they were looking at is going away anyway, so no half-filled form
// is lost. Renders nothing. Must sit inside the router.
import { useEffect, useRef } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useLocation } from "react-router-dom"
import { useRegisterSW } from "virtual:pwa-register/react"

// How often an open tab asks whether there has been a deploy (coming back to
// the tab asks too).
const UPDATE_CHECK_MS = 5 * 60 * 1000

// A dialog that is still open after a page change (the browser's Back button,
// say) may hold typed text.
const OPEN_DIALOG = "[role='dialog'][data-state='open'], [role='alertdialog'][data-state='open']"

export function PwaAutoUpdate() {
  const { pathname } = useLocation()
  const queryClient = useQueryClient()
  const lastPathname = useRef(pathname)
  // This tab asked for the switch, so it reloads as soon as that happens.
  const switching = useRef(false)
  // Another tab did the switching; this one reloads on its next page change.
  const reloadDue = useRef(false)

  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(swUrl, registration) {
      if (!registration) return
      const check = async () => {
        // Skip while offline or mid-install; the next check tries again.
        if (registration.installing || !navigator.onLine) return
        try {
          const res = await fetch(swUrl, { cache: "no-store", headers: { "cache-control": "no-cache" } })
          if (res.status === 200) await registration.update()
        } catch {
          // Network blip — not worth surfacing.
        }
      }
      setInterval(check, UPDATE_CHECK_MS)
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") void check()
      })
    },
    // Without this, one tab switching would reload every other open tab on the
    // spot, whatever was half-typed in it.
    onNeedReload() {
      if (switching.current) window.location.reload()
      else reloadDue.current = true
    },
  })

  useEffect(() => {
    if (lastPathname.current === pathname) return
    lastPathname.current = pathname

    if (!needRefresh) return
    // Not now if a reload could lose something; the next page change tries again.
    if (!navigator.onLine || queryClient.isMutating() > 0 || document.querySelector(OPEN_DIALOG)) return

    if (reloadDue.current) {
      window.location.reload()
      return
    }
    switching.current = true
    void updateServiceWorker()
  }, [pathname, needRefresh, updateServiceWorker, queryClient])

  return null
}
