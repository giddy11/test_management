// components/pwa/PwaAutoUpdate.tsx — keeps open tabs on the latest deploy
// without anyone having to refresh, hard or otherwise.
//
// Why this exists: the service worker serves the app from its own cache, so a
// plain refresh (F5) shows whatever version it last installed — only
// Ctrl+Shift+R, which skips the worker, got past it. The worker downloads a new
// version in the background and waits; this component is what switches to it.
// It does so at the first moment nothing can be lost:
//   · as soon as it is ready, or straight away if it was already waiting when
//     this page opened (the reload after a deploy);
//   · when you come back to the tab;
//   · when you move to another page (what you were looking at is going anyway).
// It holds back while a save is in flight, a dialog is open, or you have typed
// into something on this page — then it waits for the next page change.
// Renders nothing. Must sit inside the router.
import { useCallback, useEffect, useRef } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useLocation } from "react-router-dom"
import { useRegisterSW } from "virtual:pwa-register/react"

// How often an open tab asks whether there has been a deploy (coming back to
// the tab asks too).
const UPDATE_CHECK_MS = 5 * 60 * 1000

// A dialog that is still open after a page change (the browser's Back button,
// say) may hold typed text.
const OPEN_DIALOG = "[role='dialog'][data-state='open'], [role='alertdialog'][data-state='open']"

// A switch nobody asked for (not a page change) is never made twice within this
// window, so two builds taking turns at the edge can't bounce a tab for ever.
const SWITCHED_AT_KEY = "sd4u_sw_switch_at"
const MIN_GAP_MS = 30 * 1000

function switchedRecently() {
  try {
    return Date.now() - Number(sessionStorage.getItem(SWITCHED_AT_KEY) ?? 0) < MIN_GAP_MS
  } catch {
    // No storage means no loop guard — so don't switch unprompted.
    return true
  }
}

function markSwitched() {
  try {
    sessionStorage.setItem(SWITCHED_AT_KEY, String(Date.now()))
  } catch {
    // See switchedRecently.
  }
}

export function PwaAutoUpdate() {
  const { pathname } = useLocation()
  const queryClient = useQueryClient()
  const lastPathname = useRef(pathname)
  // This tab asked for the switch, so it reloads as soon as that happens.
  const switching = useRef(false)
  // Another tab did the switching; this one reloads when it is safe to.
  const reloadDue = useRef(false)
  // Something was typed or picked on this page since it opened.
  const edited = useRef(false)
  // The latest `attempt`, for the callbacks the service worker holds on to.
  const attemptRef = useRef<(leaving: boolean) => void>(() => {})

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
      setInterval(() => {
        void check()
        // An update held back earlier (a dialog was open) gets another go.
        attemptRef.current(false)
      }, UPDATE_CHECK_MS)
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState !== "visible") return
        attemptRef.current(false)
        void check()
      })
    },
    // Without this, one tab switching would reload every other open tab on the
    // spot, whatever was half-typed in it.
    onNeedReload() {
      if (switching.current) {
        window.location.reload()
        return
      }
      reloadDue.current = true
      attemptRef.current(false)
    },
  })

  // `leaving`: the user is already on their way to another page.
  const attempt = useCallback(
    (leaving: boolean) => {
      if (!needRefresh && !reloadDue.current) return
      // Not now if a reload could lose something; the next chance tries again.
      if (!navigator.onLine || queryClient.isMutating() > 0 || document.querySelector(OPEN_DIALOG)) return
      if (!leaving && (edited.current || switchedRecently())) return

      markSwitched()
      if (reloadDue.current) {
        window.location.reload()
        return
      }
      switching.current = true
      void updateServiceWorker()
    },
    [needRefresh, updateServiceWorker, queryClient],
  )

  useEffect(() => {
    attemptRef.current = attempt
  }, [attempt])

  // The new version is ready: either it just finished downloading, or it was
  // already waiting when this page opened.
  useEffect(() => {
    attempt(false)
  }, [attempt])

  // Typing into a form (or picking a file, ticking a box) is the one thing a
  // reload would throw away that no request is saving.
  useEffect(() => {
    const mark = () => {
      edited.current = true
    }
    document.addEventListener("input", mark, true)
    document.addEventListener("change", mark, true)
    return () => {
      document.removeEventListener("input", mark, true)
      document.removeEventListener("change", mark, true)
    }
  }, [])

  useEffect(() => {
    if (lastPathname.current === pathname) return
    lastPathname.current = pathname
    attempt(true)
    // A new page starts clean.
    edited.current = false
  }, [pathname, attempt])

  return null
}
