// components/browserLog/inspectorContext.ts — what the request inspector knows
// about where the log came from, for "Explain this failure": the project (the
// AI request is made in it), the bug or ticket the log is attached to, and the
// whole log (the other requests and steps around the one being explained).
import { createContext, useContext } from "react"
import type { BrowserLog } from "@/lib/browserLog"

export interface LogOrigin {
  projectId?: string
  // Set for a bug: the explanation can be posted to it as a comment.
  bugId?: string
  ticket?: { title?: string; description?: string }
  // The project's git repositories ("github.com/acme/portal"): a stack frame
  // opens in the VS Code folder whose remote is one of them.
  repositories?: string[]
}

export interface InspectorContextValue extends LogOrigin {
  log: BrowserLog | null
}

export const InspectorContext = createContext<InspectorContextValue>({ log: null })
export const useInspector = () => useContext(InspectorContext)
