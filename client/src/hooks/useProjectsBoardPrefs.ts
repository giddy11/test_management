// hooks/useProjectsBoardPrefs.ts — the projects page's personal settings,
// kept in this browser per user: pinned projects (listed first), and the
// layout, sort and filter last used.
import { useCallback, useEffect, useState } from "react"
import { useAuth } from "@/contexts/AuthContext"
import type { ProjectShow, ProjectSort } from "@/types/project.types"

export type ProjectsLayout = "grid" | "list"

interface BoardPrefs {
  pinned: string[]
  layout: ProjectsLayout
  sort: ProjectSort
  show: ProjectShow
}

const DEFAULTS: BoardPrefs = { pinned: [], layout: "grid", sort: "attention", show: "all" }
const MAX_PINNED = 50

function read(key: string): BoardPrefs {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return DEFAULTS
    const saved = JSON.parse(raw) as Partial<BoardPrefs>
    return {
      pinned: Array.isArray(saved.pinned) ? saved.pinned.filter((id) => typeof id === "string").slice(0, MAX_PINNED) : [],
      layout: saved.layout === "list" ? "list" : "grid",
      sort: (["attention", "activity", "name", "newest"] as const).includes(saved.sort as ProjectSort)
        ? (saved.sort as ProjectSort)
        : DEFAULTS.sort,
      show: (["all", "attention", "quiet"] as const).includes(saved.show as ProjectShow)
        ? (saved.show as ProjectShow)
        : DEFAULTS.show,
    }
  } catch {
    return DEFAULTS
  }
}

export function useProjectsBoardPrefs() {
  const { user } = useAuth()
  const key = `sd4u_projects_board:${user?.id ?? "anon"}`
  const [prefs, setPrefs] = useState<BoardPrefs>(() => read(key))

  // A different person signing in on this browser gets their own settings.
  useEffect(() => setPrefs(read(key)), [key])

  const update = useCallback(
    (patch: Partial<BoardPrefs> | ((p: BoardPrefs) => Partial<BoardPrefs>)) => {
      setPrefs((prev) => {
        const next = { ...prev, ...(typeof patch === "function" ? patch(prev) : patch) }
        try {
          localStorage.setItem(key, JSON.stringify(next))
        } catch {
          // Storage full or blocked: the setting lasts until the page reloads.
        }
        return next
      })
    },
    [key]
  )

  const togglePin = useCallback(
    (id: string) =>
      update((p) => ({
        pinned: p.pinned.includes(id) ? p.pinned.filter((x) => x !== id) : [...p.pinned, id].slice(-MAX_PINNED),
      })),
    [update]
  )

  return { ...prefs, update, togglePin }
}
