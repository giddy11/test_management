// components/layout/AiTokenIndicator.tsx — a small pill in the app header with
// how many AI tokens the signed-in person has left, so nobody has to open
// Settings to find out. It is always their OWN balance, admins included: the
// team's total is somebody else's tokens added up, so it isn't the headline.
// People who manage tokens (ai.managecredits) get the team's total in the hover
// text, and both in Settings → AI.
//
// Only shows while AI use on the organisation's key is counted in tokens
// (metering on) — with it off, or on someone's own key, there is no balance to
// show. Turns red at zero. Click through to Settings → AI for the detail.
import { Link } from "react-router-dom"
import { Coins } from "lucide-react"
import { useAuth } from "@/contexts/AuthContext"
import { useAiCreditSummary, useAiStatus } from "@/hooks/useAi"
import { cn } from "@/lib/utils"

const count = (n: number) => n.toLocaleString("en-US")

export function AiTokenIndicator() {
  const { can } = useAuth()
  const canUse = can("ai.use")
  const canManage = can("ai.managecredits")
  const { data: status } = useAiStatus(undefined, canUse)
  const { data: team } = useAiCreditSummary(canManage)

  // My own balance: only when AI runs on the organisation's key and it is metered.
  const own = status?.source === "organization" && status.credits ? status.credits.balance : null
  if (own === null) return null

  const empty = own <= 0
  const teamTotal = canManage && team?.metered === true ? team.totalBalance : null
  const title =
    `Your AI tokens: ${count(own)}. They are used as AI runs on the organisation's key.` +
    (teamTotal !== null ? ` Left across the team: ${count(teamTotal)}. Click to manage.` : "")

  return (
    <Link
      to="/settings?tab=ai"
      title={title}
      data-cy="ai-token-indicator"
      className={cn(
        "mr-1 inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap hover:brightness-110",
        empty
          ? "border-destructive/40 bg-destructive/10 text-destructive"
          : "border-border bg-muted/50 text-muted-foreground",
      )}
    >
      <Coins className="size-3.5 shrink-0" aria-hidden />
      <span data-cy="ai-token-total">{count(own)}</span>
      {/* On a phone the number stays, the words go. */}
      <span className="hidden sm:inline">tokens left</span>
    </Link>
  )
}
