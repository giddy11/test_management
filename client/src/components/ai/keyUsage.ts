// components/ai/keyUsage.ts — how today's use of a model reads beside it.
import type { AiKeyUsage } from "@/types/ai.types"

export const clockTime = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })

// null = not used today.
export function usageNote(usage: AiKeyUsage | undefined): string | null {
  if (!usage) return null
  if (usage.limitedAt) return `limit hit ${clockTime(usage.limitedAt)}`
  return `${usage.requests} today`
}
