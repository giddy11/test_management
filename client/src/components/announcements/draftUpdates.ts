// components/announcements/draftUpdates.ts — the updates being written on the
// Announcements page, and how the AI's version of them goes into the form.
import type { DraftedUpdate, SuggestedUpdate } from "@/types/ai.types"
import type { BroadcastAudience } from "./AudiencePicker"

// Who last set a field. The AI only fills in what the admin hasn't chosen.
export type SetBy = "default" | "ai" | "admin"

export interface DraftUpdate {
  key: number
  title: string
  body: string
  // The AI wrote the text and the admin hasn't changed it since.
  byAi: boolean
  audience: BroadcastAudience
  audienceBy: SetBy
  recipientIds: Set<string>
}

let nextDraftKey = 1

export const emptyDraft = (): DraftUpdate => ({
  key: nextDraftKey++,
  title: "",
  body: "",
  byAi: false,
  audience: "admins",
  audienceBy: "default",
  recipientIds: new Set(),
})

// A suggestion the admin picked, as an update in the form.
export const fromSuggestion = ({ title, body, audience }: SuggestedUpdate): DraftUpdate => ({
  ...emptyDraft(),
  title,
  body,
  byAi: true,
  audience,
  audienceBy: "ai",
})

export const hasText = (d: DraftUpdate) => Boolean(d.title.trim() || d.body.trim())

// Worth telling the AI about: it has text, or the admin already chose who gets it.
export const isStarted = (d: DraftUpdate) => hasText(d) || d.audienceBy === "admin"

// The form after an AI draft. `sent` is what the AI was given, in the order it
// numbered them (`from` counts from 1).
export function withAiUpdates(sent: DraftUpdate[], written: DraftedUpdate[]): DraftUpdate[] {
  const rewritten = new Set(written.map((u) => u.from))
  return [
    ...written.map((u): DraftUpdate => {
      const source = sent[u.from - 1]
      const text = { key: nextDraftKey++, title: u.title, body: u.body, byAi: true }
      // Who it goes to stays as the admin set it, the people they picked included.
      if (source?.audienceBy === "admin") return { ...source, ...text }
      return { ...text, audience: u.audience, audienceBy: "ai", recipientIds: new Set() }
    }),
    // The admin's own words are kept even if the AI left them out.
    ...sent.filter((d, i) => !d.byAi && !rewritten.has(i + 1)),
  ]
}
