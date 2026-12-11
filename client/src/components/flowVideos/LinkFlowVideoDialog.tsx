import { useEffect, useMemo, useState } from "react"
import { Check, Search } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { TicketStatusBadge, TicketTypeIcon } from "@/components/tickets/TicketStatusBadge"
import { useAddFlowVideoLink } from "@/hooks/useFlowVideos"
import { useTicketCandidates, useSimilarTickets } from "@/hooks/useTicketLinks"
import { useDebounce } from "@/hooks/useDebounce"
import { CANDIDATE_MIN_LENGTH, ticketKey } from "@/lib/ticketLinks"
import { ApiError } from "@/transport/http"
import type { FlowVideo } from "@/types/flowVideo.types"
import type { SimilarTicket } from "@/types/ticketLink.types"

// Says which bugs, feature requests and tickets of the project a video shows.
// Search by title or paste a reference code (BF-…, FR-…, TKT-…), then press Link
// on each: the dialog stays open so several can be linked in one go. Before
// anything is typed, tickets with a title like the video's are offered.
// `video` is read live from the list, so a link made here shows as Linked at once.
export function LinkFlowVideoDialog({ open, onOpenChange, video }: { open: boolean; onOpenChange: (open: boolean) => void; video: FlowVideo | null }) {
  const projectId = video?.projectId ?? ""
  const add = useAddFlowVideoLink(projectId)
  const [query, setQuery] = useState("")
  // The one being linked just now, so its button shows it.
  const [pending, setPending] = useState<string | null>(null)

  // Start clean on every open.
  useEffect(() => {
    if (open) setQuery("")
  }, [open])

  const term = useDebounce(query, 300)
  const searching = query.trim().length >= CANDIDATE_MIN_LENGTH
  const { data: found = [], isFetching } = useTicketCandidates(projectId, term)
  const { data: similar = [] } = useSimilarTickets(projectId, video?.title ?? "", undefined, open && !searching)

  const linked = useMemo(() => new Set((video?.links ?? []).map((l) => ticketKey(l.ticket))), [video])
  const results = searching ? found : similar

  const link = (t: SimilarTicket) => {
    if (!video) return
    setPending(ticketKey(t))
    add.mutate(
      { videoId: video.id, itemType: t.type, itemId: t.id },
      {
        onSuccess: () => toast.success(`Linked to ${t.referenceCode}`),
        onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't link the video"),
        onSettled: () => setPending(null),
      }
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl" data-cy="link-flow-video-dialog">
        <DialogHeader>
          <DialogTitle>Link a bug, feature request or ticket</DialogTitle>
          <DialogDescription>
            Pick what “{video?.title}” shows. Search this project by title, or paste a reference code like BF-20260728-014. People reading that item can then watch the video.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
            <Input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by title or reference code…"
              className="pl-8"
              aria-label="Search bugs, feature requests and tickets"
              data-cy="link-flow-video-search"
            />
          </div>

          <div className="max-h-72 space-y-1 overflow-y-auto rounded-md border p-1" data-cy="link-flow-video-results">
            {!searching && results.length > 0 && <p className="px-2.5 pb-0.5 pt-1.5 text-xs font-medium text-muted-foreground">Similar to this video’s title</p>}
            {!searching && results.length === 0 && (
              <p className="p-3 text-center text-sm text-muted-foreground">Type at least {CANDIDATE_MIN_LENGTH} characters to search.</p>
            )}
            {searching && results.length === 0 && !isFetching && <p className="p-3 text-center text-sm text-muted-foreground">Nothing matches.</p>}
            {results.map((t) => {
              const key = ticketKey(t)
              const done = linked.has(key)
              return (
                <div key={key} className="flex items-center gap-2 rounded-md px-2.5 py-2 hover:bg-accent/50" data-cy="link-flow-video-result">
                  <div className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-2">
                      <TicketTypeIcon type={t.type} className="text-muted-foreground" />
                      <span className="shrink-0 font-mono text-xs text-muted-foreground">{t.referenceCode}</span>
                      <span className="min-w-0 truncate text-sm font-medium" title={t.title}>
                        {t.title}
                      </span>
                    </span>
                    <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 pl-[1.375rem]">
                      <TicketStatusBadge type={t.type} status={t.status} />
                      <span className="text-xs text-muted-foreground">{new Date(t.createdAt).toLocaleDateString()}</span>
                    </span>
                  </div>
                  {done ? (
                    <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                      <Check className="size-3.5" /> Linked
                    </span>
                  ) : (
                    <Button type="button" size="sm" variant="outline" className="shrink-0" disabled={add.isPending} onClick={() => link(t)} data-cy="link-flow-video-pick">
                      {pending === key ? "Linking…" : "Link"}
                    </Button>
                  )}
                </div>
              )
            })}
          </div>
        </div>

        <DialogFooter>
          <Button type="button" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
