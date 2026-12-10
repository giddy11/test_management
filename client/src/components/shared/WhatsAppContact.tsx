// components/shared/WhatsAppContact.tsx — a person's name that opens a drafted
// WhatsApp message about the item they're on.
//
// Click the name, see the message the system has drafted (bug / feature request /
// ticket details, a trimmed description and a link back), tweak it if needed, and
// open WhatsApp with it ready to send. Nothing is sent from here: WhatsApp opens
// with the text filled in and the person presses send themselves.
import { useMemo, useState, type ReactNode } from "react"
import { Copy, MessageCircle } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Textarea } from "@/components/ui/textarea"
import { useAuth } from "@/contexts/AuthContext"
import {
  DRAFT_PURPOSES,
  buildWhatsAppDraft,
  buildWhatsAppUrl,
  type ContactRole,
  type DraftItem,
  type DraftPurpose,
} from "@/lib/whatsappDraft"

interface Props {
  name: string
  /** Their WhatsApp number (international format). Missing = the message can only be copied. */
  phone?: string | null
  role: ContactRole
  item: DraftItem
  /** Their account id, so you aren't offered a message to yourself. */
  userId?: string
  /** A deactivated account can't be messaged about work. */
  deactivated?: boolean
  /** What to show as the clickable text; defaults to the name. */
  children?: ReactNode
}

export function WhatsAppContact({ name, phone, role, item, userId, deactivated, children }: Props) {
  const { user } = useAuth()
  const purposes = DRAFT_PURPOSES[role]
  const [open, setOpen] = useState(false)
  const [purpose, setPurpose] = useState<DraftPurpose>(purposes[0].id)
  // The sender's own edits; null = show the generated draft.
  const [edited, setEdited] = useState<string | null>(null)

  const generated = useMemo(
    () => buildWhatsAppDraft({ item, purpose, recipientName: name, senderName: user?.name }),
    [item, purpose, name, user?.name]
  )
  const text = edited ?? generated
  const url = buildWhatsAppUrl(phone, text)

  const label = children ?? name
  // Nothing to say to yourself, or to a deactivated account.
  if (deactivated || (userId && user?.id === userId)) return <>{label}</>

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success("Message copied")
    } catch {
      toast.error("Couldn't copy — select the text and copy it instead")
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        // A fresh draft each time it's opened — item details may have changed since.
        if (!next) setEdited(null)
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          data-cy={`whatsapp-${role}`}
          title={`Message ${name} on WhatsApp`}
          className="inline-flex items-center gap-1 rounded-sm font-medium text-foreground underline decoration-dotted underline-offset-4 hover:text-primary focus-visible:outline-2 focus-visible:outline-ring"
        >
          {label}
          <MessageCircle className="size-3.5 text-emerald-600" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(26rem,calc(100vw-2rem))] space-y-3" data-cy="whatsapp-popover">
        <div>
          <p className="text-sm font-medium">Message {name} on WhatsApp</p>
          <p className="text-xs text-muted-foreground">
            {url ? `Opens WhatsApp with this draft for ${phone}. You press send.` : "Review the draft, then send it your way."}
          </p>
        </div>

        {!url && (
          <p
            className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300"
            data-cy="whatsapp-no-number"
          >
            {phone
              ? `${name}'s number (${phone}) doesn't look like a WhatsApp number.`
              : `${name} has no WhatsApp number we can see here (they may not have added one, or may no longer be on this project).`}{" "}
            You can still copy the message.
          </p>
        )}

        <div className="flex flex-wrap gap-1.5" role="group" aria-label="What is the message for?">
          {purposes.map((p) => (
            <Button
              key={p.id}
              type="button"
              size="sm"
              variant={p.id === purpose ? "secondary" : "outline"}
              aria-pressed={p.id === purpose}
              data-cy={`whatsapp-purpose-${p.id}`}
              onClick={() => {
                setPurpose(p.id)
                setEdited(null)
              }}
            >
              {p.label}
            </Button>
          ))}
        </div>

        <Textarea
          value={text}
          onChange={(e) => setEdited(e.target.value)}
          aria-label="Message draft"
          data-cy="whatsapp-draft"
          className="max-h-64 min-h-40 overflow-y-auto font-mono text-xs leading-relaxed"
        />

        <div className="flex flex-wrap items-center justify-end gap-2">
          {edited !== null && (
            <Button type="button" variant="ghost" size="sm" className="mr-auto" onClick={() => setEdited(null)}>
              Reset draft
            </Button>
          )}
          <Button type="button" variant="outline" size="sm" onClick={copy} data-cy="whatsapp-copy">
            <Copy className="mr-1 size-4" /> Copy
          </Button>
          {url ? (
            <Button asChild size="sm" className="bg-emerald-600 text-white hover:bg-emerald-700">
              <a href={url} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)} data-cy="whatsapp-open">
                <MessageCircle className="mr-1 size-4" /> Open WhatsApp
              </a>
            </Button>
          ) : (
            <Button size="sm" disabled data-cy="whatsapp-open">
              <MessageCircle className="mr-1 size-4" /> Open WhatsApp
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
