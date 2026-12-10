// components/shared/WhatsAppCount.tsx — how many times WhatsApp has been opened with
// a drafted message about this item, and the latest few (who, to whom, when).
//
// It counts messages STARTED: ServiceDesk4u opens WhatsApp with the text filled in
// and the person presses send there, so delivery isn't something it can see.
import { MessageCircle } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { useWhatsAppMessages } from "@/hooks/useWhatsAppMessages"
import { DRAFT_PURPOSES, type DraftItemType, type DraftPurpose } from "@/lib/whatsappDraft"

const PURPOSE_LABEL = new Map<DraftPurpose, string>(
  Object.values(DRAFT_PURPOSES).flatMap((list) => list.map((p) => [p.id, p.label] as const))
)

function when(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
}

export function WhatsAppCount({ type, id }: { type: DraftItemType; id: string }) {
  const { data } = useWhatsAppMessages(type, id)
  // Nothing to show until someone has messaged about it.
  if (!data || data.count === 0) return null

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" data-cy="whatsapp-count" title="WhatsApp messages opened about this" className="rounded-full">
          <Badge variant="outline" className="gap-1 border-emerald-600/40 text-emerald-700 dark:text-emerald-400">
            <MessageCircle className="size-3" aria-hidden />
            WhatsApp ×{data.count}
          </Badge>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(24rem,calc(100vw-2rem))] space-y-2" data-cy="whatsapp-count-popover">
        <div>
          <p className="text-sm font-medium">
            {data.count === 1 ? "1 WhatsApp message" : `${data.count} WhatsApp messages`} opened
          </p>
          <p className="text-xs text-muted-foreground">
            Counted when someone opens WhatsApp with a drafted message. Whether it was then sent is up to them.
          </p>
        </div>
        <ul className="divide-y rounded-md border text-xs">
          {data.recent.map((m) => (
            <li key={m.id} className="px-2.5 py-1.5" data-cy="whatsapp-count-entry">
              <p>
                <span className="font-medium">{m.senderName ?? "Someone"}</span> → <span className="font-medium">{m.recipientName}</span>
              </p>
              <p className="text-muted-foreground">
                {PURPOSE_LABEL.get(m.purpose) ?? m.purpose} · {when(m.createdAt)}
              </p>
            </li>
          ))}
        </ul>
        {data.count > data.recent.length && (
          <p className="text-xs text-muted-foreground">Showing the latest {data.recent.length}.</p>
        )}
      </PopoverContent>
    </Popover>
  )
}
