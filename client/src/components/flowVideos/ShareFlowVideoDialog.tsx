import { useState } from "react"
import { Globe, Link2, Lock, Mail, RefreshCw, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import {
  useFlowVideoSharing,
  useInviteToFlowVideo,
  useRemoveFlowVideoInvite,
  useResendFlowVideoInvite,
  useSetFlowVideoLinkAccess,
} from "@/hooks/useFlowVideos"
import { timeAgo } from "@/lib/timeAgo"
import { ApiError } from "@/transport/http"
import type { FlowVideo, FlowVideoInvite, FlowVideoLinkAccess } from "@/types/flowVideo.types"
import { initials } from "./media"

// Good enough to catch a typo; the server checks it again, and the email itself
// is the real test.
const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}$/
const MAX_AT_ONCE = 20
const MESSAGE_MAX = 500

const ACCESS_TEXT: Record<FlowVideoLinkAccess, { label: string; hint: string }> = {
  restricted: { label: "Restricted", hint: "Only the people you add above can watch, each with their own link." },
  anyone: { label: "Anyone with the link", hint: "Anyone on the internet who has the link can watch it, with no sign-in." },
}

async function copy(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(done)
  } catch {
    toast.error("Couldn't copy: the browser blocked the clipboard")
  }
}

// Shares a flow video with people outside the organisation, the way a file is shared:
// add people by email (each gets a link of their own), or let anyone with the link
// watch. They need no account. `video` null = closed.
export function ShareFlowVideoDialog({ video, onClose }: { video: FlowVideo | null; onClose: () => void }) {
  return (
    <Dialog open={Boolean(video)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg" data-cy="share-flow-video-dialog">
        <DialogHeader className="pr-6">
          <DialogTitle className="leading-snug">Share “{video?.title}”</DialogTitle>
          <DialogDescription>People you share this with can watch it without signing in to ServiceDesk4u.</DialogDescription>
        </DialogHeader>
        {/* Keyed, so each video starts with an empty form. */}
        {video && <ShareBody key={video.id} video={video} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  )
}

function ShareBody({ video, onClose }: { video: FlowVideo; onClose: () => void }) {
  const sharing = useFlowVideoSharing(video.id)
  const setAccess = useSetFlowVideoLinkAccess(video.projectId, video.id)
  const invite = useInviteToFlowVideo(video.projectId, video.id)
  const removeInvite = useRemoveFlowVideoInvite(video.projectId, video.id)
  const resend = useResendFlowVideoInvite(video.id)

  // The addresses typed so far (chips), the one being typed, and the sender's note.
  const [chips, setChips] = useState<string[]>([])
  const [draft, setDraft] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  const [message, setMessage] = useState("")

  const typed = draft.trim().toLowerCase()
  const recipients = [...new Set([...chips, ...(EMAIL.test(typed) ? [typed] : [])])].slice(0, MAX_AT_ONCE)

  // Turns what was typed or pasted into chips and returns the words that aren't an
  // address: they stay in the box, with the reason, instead of being lost.
  const commit = (text: string): string[] => {
    const words = text.split(/[\s,;]+/).filter(Boolean)
    const good = words.map((w) => w.toLowerCase()).filter((w) => EMAIL.test(w))
    const bad = words.filter((w) => !EMAIL.test(w.toLowerCase()))
    if (good.length) setChips((prev) => [...new Set([...prev, ...good])].slice(0, MAX_AT_ONCE))
    setProblem(bad.length ? `“${bad[0]}” isn't a valid email address` : null)
    return bad
  }

  const onDraftChange = (value: string) => {
    // A comma, space or paste of several addresses finishes the ones before the last.
    const parts = value.split(/[\s,;]+/)
    if (parts.length > 1) {
      const bad = commit(parts.slice(0, -1).join(" "))
      setDraft([...bad, parts[parts.length - 1]].filter(Boolean).join(" "))
    } else {
      setDraft(value)
      setProblem(null)
    }
  }

  const finishDraft = () => {
    if (draft.trim()) setDraft(commit(draft).join(" "))
  }

  const send = () => {
    invite.mutate(
      { emails: recipients, message: message.trim() || undefined },
      {
        onSuccess: ({ results }) => {
          const failed = results.filter((r) => !r.emailed).map((r) => r.email)
          if (failed.length === 0) {
            toast.success(results.length === 1 ? `Link sent to ${results[0]!.email}` : `Links sent to ${results.length} people`)
          } else {
            toast.warning(`Shared, but the email to ${failed.join(", ")} didn't go out. Use Send again, or copy their link from the list.`)
          }
          setChips([])
          setDraft("")
          setProblem(null)
          setMessage("")
        },
        onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't share the video"),
      }
    )
  }

  const changeAccess = (access: FlowVideoLinkAccess) =>
    setAccess.mutate(access, {
      onSuccess: () => toast.success(access === "anyone" ? "Anyone with the link can now watch" : "Link turned off. Only the people you added can watch"),
      onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't change who can watch"),
    })

  const sendAgain = (person: FlowVideoInvite) =>
    resend.mutate(person.id, {
      onSuccess: (emailed) => (emailed ? toast.success(`Link sent again to ${person.email}`) : toast.error(`The email to ${person.email} didn't go out. Copy their link instead.`)),
      onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't send the email"),
    })

  const remove = (person: FlowVideoInvite) =>
    removeInvite.mutate(person.id, {
      onSuccess: () => toast.success(`${person.email} can no longer watch. Their link stops working.`),
      onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't remove them"),
    })

  if (sharing.isError) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground" role="alert" data-cy="share-error">
          {sharing.error instanceof ApiError ? sharing.error.message : "Couldn't load who this video is shared with."}
        </p>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </div>
    )
  }

  const access = sharing.data?.linkAccess ?? video.shareAccess ?? "restricted"
  const people = sharing.data?.invites ?? []

  return (
    <div className="space-y-5">
      {/* Add people */}
      <div className="space-y-2">
        <Label htmlFor="share-emails">Add people</Label>
        <div
          className="flex flex-wrap items-center gap-1.5 rounded-md border bg-background p-1.5 focus-within:ring-2 focus-within:ring-ring"
          onClick={(e) => e.currentTarget.querySelector("input")?.focus()}
        >
          {chips.map((email) => (
            <span key={email} className="flex items-center gap-1 rounded-full bg-muted py-0.5 pl-2.5 pr-1 text-sm" data-cy="share-chip">
              {email}
              <button
                type="button"
                onClick={() => setChips((prev) => prev.filter((c) => c !== email))}
                className="rounded-full p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                aria-label={`Remove ${email}`}
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
          <input
            id="share-emails"
            // Text, not "email": that type strips the space that ends an address.
            type="text"
            inputMode="email"
            autoComplete="off"
            value={draft}
            placeholder={chips.length ? "" : "name@company.com, another@company.com"}
            onChange={(e) => onDraftChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && draft.trim()) {
                e.preventDefault()
                finishDraft()
              } else if (e.key === "Backspace" && !draft && chips.length) {
                setChips((prev) => prev.slice(0, -1))
              }
            }}
            onBlur={finishDraft}
            className="min-w-40 flex-1 bg-transparent px-1.5 py-1 text-sm outline-none placeholder:text-muted-foreground"
            aria-invalid={Boolean(problem)}
            aria-describedby={problem ? "share-emails-problem" : undefined}
            data-cy="share-emails-input"
          />
        </div>
        {problem && (
          <p id="share-emails-problem" className="text-xs text-destructive" role="alert" data-cy="share-emails-problem">
            {problem}
          </p>
        )}
        {recipients.length > 0 && (
          <>
            <Textarea
              value={message}
              onChange={(e) => setMessage(e.target.value.slice(0, MESSAGE_MAX))}
              rows={2}
              placeholder="Add a message (optional)"
              aria-label="Message to include in the email"
              data-cy="share-message"
            />
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                {recipients.length === 1 ? "They get" : `${recipients.length} people get`} an email with a link to watch. They'll see the title and description.
              </p>
              <Button size="sm" onClick={send} disabled={invite.isPending} data-cy="share-send">
                <Mail className="size-4" /> {invite.isPending ? "Sending…" : "Send"}
              </Button>
            </div>
          </>
        )}
      </div>

      {/* Who already has access */}
      <div className="space-y-2">
        <h3 className="text-sm font-medium">People with access</h3>
        {sharing.isLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : people.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-cy="share-no-people">
            No one yet. Add an email address above and they get a link of their own.
          </p>
        ) : (
          <ul className="divide-y rounded-lg border" data-cy="share-people">
            {people.map((p) => (
              <li key={p.id} className="flex items-center gap-2.5 p-2.5" data-cy="share-person">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary" aria-hidden>
                  {initials(p.email)}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{p.email}</p>
                  <p className={p.lastSentAt || p.viewCount > 0 ? "text-xs text-muted-foreground" : "text-xs text-amber-600 dark:text-amber-500"}>
                    {p.viewCount > 0
                      ? `Watched ${p.viewCount === 1 ? "once" : `${p.viewCount} times`}${p.lastViewedAt ? ` · last ${timeAgo(p.lastViewedAt)}` : ""}`
                      : p.lastSentAt
                        ? `Emailed ${timeAgo(p.lastSentAt)} · not watched yet`
                        : "The email didn't go out. Copy their link or send again"}
                  </p>
                </div>
                <Button variant="ghost" size="icon" className="size-8" onClick={() => void copy(p.url, `Copied ${p.email}'s link`)} title="Copy their link" aria-label={`Copy ${p.email}'s link`} data-cy="share-copy-invite">
                  <Link2 className="size-4" />
                </Button>
                <Button variant="ghost" size="icon" className="size-8" onClick={() => sendAgain(p)} disabled={resend.isPending} title="Send the email again" aria-label={`Send ${p.email} the email again`} data-cy="share-resend">
                  <RefreshCw className="size-4" />
                </Button>
                <Button variant="ghost" size="icon" className="size-8 text-muted-foreground hover:text-destructive" onClick={() => remove(p)} disabled={removeInvite.isPending} title="Remove access" aria-label={`Remove ${p.email}`} data-cy="share-remove">
                  <X className="size-4" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Anyone with the link */}
      <div className="space-y-2">
        <h3 className="text-sm font-medium">General access</h3>
        <div className="flex items-start gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground" aria-hidden>
            {access === "anyone" ? <Globe className="size-4" /> : <Lock className="size-4" />}
          </span>
          <div className="min-w-0 flex-1 space-y-1">
            <Select value={access} onValueChange={(v) => changeAccess(v as FlowVideoLinkAccess)} disabled={sharing.isLoading || setAccess.isPending}>
              <SelectTrigger className="h-8 w-full max-w-60" aria-label="Who can watch with the link" data-cy="share-access">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(ACCESS_TEXT) as FlowVideoLinkAccess[]).map((a) => (
                  <SelectItem key={a} value={a}>
                    {ACCESS_TEXT[a].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground" data-cy="share-access-hint">
              {ACCESS_TEXT[access].hint}
            </p>
          </div>
          {access === "anyone" && sharing.data?.linkUrl && (
            <Button variant="outline" size="sm" onClick={() => void copy(sharing.data!.linkUrl!, "Link copied. Anyone who has it can watch.")} data-cy="share-copy-link">
              <Link2 className="size-4" /> Copy link
            </Button>
          )}
        </div>
        {access === "anyone" && (
          <p className="ml-12 text-xs text-muted-foreground">Anyone can pass the link on. Switch back to Restricted and it stops working at once.</p>
        )}
      </div>

      <DialogFooter>
        <Button variant="outline" onClick={onClose} data-cy="share-done">
          Done
        </Button>
      </DialogFooter>
    </div>
  )
}
