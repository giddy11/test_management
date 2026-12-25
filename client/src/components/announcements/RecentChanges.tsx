// components/announcements/RecentChanges.tsx — "New in the last 24 hours" on the
// Announcements page, so the admin doesn't have to write down what's new first.
//
//   1. The list fills itself: the server reads the app's changes from GitHub.
//   2. On a click, the AI works out what they mean for people and suggests updates.
//   3. The admin ticks the ones to use, and they go into the form below.
// Nothing is published from here.
import { Fragment, useState, type ReactNode } from "react"
import { History } from "lucide-react"
import { toast } from "sonner"
import { AiDraftButton } from "@/components/ai/AiDraftButton"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { useAuth } from "@/contexts/AuthContext"
import { useAiStatus, useUpdateSuggestions } from "@/hooks/useAi"
import { useRecentChanges, type RecentChange } from "@/hooks/useRecentChanges"
import { timeAgo } from "@/lib/timeAgo"
import { ApiError } from "@/transport/http"
import { formatTokens, type SuggestedUpdate, type UpdateSuggestions } from "@/types/ai.types"

// How many changes are listed before "and N more".
const LISTED = 8

const messageOf = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback)

function ChangeLink({ title, url }: { title: string; url: string }) {
  return (
    <a href={url} target="_blank" rel="noreferrer" className="underline-offset-4 hover:underline">
      {title}
    </a>
  )
}

function ChangeList({ changes }: { changes: RecentChange[] }) {
  return (
    <ul className="space-y-1 text-xs">
      {changes.slice(0, LISTED).map((c) => (
        <li key={c.sha} className="flex items-baseline justify-between gap-3">
          <span className="truncate">
            <ChangeLink title={c.title} url={c.url} />
          </span>
          <span className="shrink-0 text-muted-foreground">{timeAgo(c.at)}</span>
        </li>
      ))}
      {changes.length > LISTED && <li className="text-muted-foreground">and {changes.length - LISTED} more</li>}
    </ul>
  )
}

interface SuggestionListProps {
  suggestions: UpdateSuggestions
  // How many changes were made after the ones these are about.
  newer: number
  busy: boolean
  onAdd: (updates: SuggestedUpdate[]) => void
  // The button that asks the AI again.
  again: ReactNode
}

function SuggestionList({ suggestions, newer, busy, onAdd, again }: SuggestionListProps) {
  const { updates, leftOut, model, creditsCharged } = suggestions
  // Both by place in the list.
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set())
  const [added, setAdded] = useState<ReadonlySet<number>>(new Set())

  const toggle = (i: number) =>
    setTicked((prev) => {
      const next = new Set(prev)
      if (next.has(i)) next.delete(i)
      else next.add(i)
      return next
    })

  const add = () => {
    onAdd(updates.filter((_, i) => ticked.has(i)))
    setAdded(new Set([...added, ...ticked]))
    setTicked(new Set())
  }

  return (
    <>
      <p className="text-xs text-muted-foreground">
        {updates.length > 0
          ? "Tick the ones you want to use and add them to the form below. You can edit them there before you publish."
          : "The AI found nothing in the latest changes that people using the app need to hear about."}
      </p>
      {newer > 0 && (
        <p className="text-xs text-amber-600">
          {newer === 1 ? "1 newer change isn't" : `${newer} newer changes aren't`} covered here yet. Look again to include{" "}
          {newer === 1 ? "it" : "them"}.
        </p>
      )}

      {updates.length > 0 && (
        <ul className="space-y-2">
          {updates.map((u, i) => (
            <li key={i} className="flex items-start gap-3 rounded-md border bg-background p-3" data-cy="suggestion">
              <Checkbox
                id={`suggestion-${i}`}
                className="mt-0.5"
                checked={ticked.has(i)}
                onCheckedChange={() => toggle(i)}
              />
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor={`suggestion-${i}`} className="cursor-pointer font-medium">
                    {u.title}
                  </label>
                  <Badge variant="outline">{u.audience === "all" ? "All users" : "All admins"}</Badge>
                  {added.has(i) && <Badge variant="secondary">Added</Badge>}
                </div>
                <p className="whitespace-pre-line text-muted-foreground">{u.body}</p>
                {u.from.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    From:{" "}
                    {u.from.map((c, n) => (
                      <Fragment key={c.url}>
                        {n > 0 && ", "}
                        <ChangeLink title={c.title} url={c.url} />
                      </Fragment>
                    ))}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {leftOut.length > 0 && <p className="text-xs text-muted-foreground">Not suggested: {leftOut.join("; ")}</p>}

      <div className="flex flex-wrap items-center gap-2">
        {updates.length > 0 && (
          <Button
            type="button"
            size="sm"
            className="h-7 px-2.5 text-xs"
            onClick={add}
            disabled={ticked.size === 0 || busy}
            data-cy="suggestions-add"
          >
            {ticked.size > 0 ? `Add ${ticked.size} to the form` : "Add to the form"}
          </Button>
        )}
        {again}
      </div>
      <p className="text-xs text-muted-foreground">
        Written by {model}
        {creditsCharged > 0 ? ` · ${formatTokens(creditsCharged)} used` : ""}. Make sure a change is live before you
        announce it.
      </p>
    </>
  )
}

interface RecentChangesProps {
  onAdd: (updates: SuggestedUpdate[]) => void
  // The form can't take any right now: the AI assistant is rewriting it, or it's being published.
  busy: boolean
}

export function RecentChanges({ onAdd, busy }: RecentChangesProps) {
  const { can } = useAuth()
  const { data: ai } = useAiStatus("announcement_draft", can("ai.use"))
  const recent = useRecentChanges(Boolean(ai?.available))
  const suggestions = useUpdateSuggestions()

  // Without AI there is nothing to pick from. The assistant below links to its settings.
  if (!ai?.available) return null

  const suggest = async () => {
    const { error } = await suggestions.refetch()
    if (error) toast.error(messageOf(error, "The AI couldn't read the changes right now. Try again in a moment."))
  }

  const askButton = (label: string) => (
    <AiDraftButton
      feature="announcement_draft"
      label={label}
      loading={suggestions.isFetching}
      onClick={() => void suggest()}
    />
  )

  const content = () => {
    if (!recent.data) {
      return recent.isError ? (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-destructive">{messageOf(recent.error, "The latest changes couldn't be loaded.")}</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 px-2.5 text-xs"
            onClick={() => void recent.refetch()}
            disabled={recent.isFetching}
          >
            Try again
          </Button>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Checking for changes…</p>
      )
    }

    if (!recent.data.connected) {
      return (
        <p className="text-xs text-muted-foreground">
          Connect GitHub and this shows what changed in the app, with updates for you to pick from. On the server, set{" "}
          <code>GITHUB_REPO</code> to the app's repository (owner/name) and <code>GITHUB_TOKEN</code> to a token that can
          read it, then restart it.
        </p>
      )
    }

    const { changes } = recent.data
    // Where the newest change the AI read is in today's list: that many came after it.
    // Not in the list any more = the suggestions are about older changes, so start afresh.
    const newer = changes.findIndex((c) => c.sha === suggestions.data?.upTo)
    if (suggestions.data && newer >= 0) {
      return (
        <SuggestionList
          // A new answer starts with nothing ticked.
          key={suggestions.dataUpdatedAt}
          suggestions={suggestions.data}
          newer={newer}
          busy={busy}
          onAdd={onAdd}
          again={askButton("Look again")}
        />
      )
    }

    if (changes.length === 0) return <p className="text-xs text-muted-foreground">No changes in the last 24 hours.</p>

    return (
      <>
        <p className="text-xs text-muted-foreground">
          {changes.length === 1 ? "1 change was" : `${changes.length} changes were`} made to the app. The AI can work out
          what {changes.length === 1 ? "it means" : "they mean"} for the people using it, and suggest updates for you to
          pick from.
        </p>
        <ChangeList changes={changes} />
        {askButton("Suggest updates")}
        <p className="text-xs text-muted-foreground" role="status">
          {suggestions.isFetching
            ? "The AI is reading the changes. This can take a minute."
            : `Sends these changes, with their code, and your latest published updates to ${ai.providerLabel ?? "the AI provider"}.`}
        </p>
      </>
    )
  }

  return (
    <section
      className="space-y-3 rounded-md border border-primary/30 bg-primary/5 p-3 text-sm"
      aria-labelledby="recent-changes-title"
      data-cy="recent-changes"
    >
      <h3 id="recent-changes-title" className="flex items-center gap-2 font-medium">
        <History className="size-4 text-primary" /> New in the last 24 hours
      </h3>
      {content()}
    </section>
  )
}
