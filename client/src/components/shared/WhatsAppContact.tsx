// components/shared/WhatsAppContact.tsx — drafted WhatsApp messages about an item.
//
// Two ways in, one draft panel:
//   WhatsAppContact  — a person's name on the item (reporter, assignee). Click it.
//   WhatsAppTeammate — a button for admins and team leads: pick ANY member of the
//                      project, e.g. to ask someone to take it on before it has
//                      been assigned to anyone.
//
// Either way the system drafts the message (the item's details, a trimmed
// description and a link back), the sender can edit it, and "Open WhatsApp" opens
// the chat with the text filled in. Nothing is sent from here: the person presses
// send in WhatsApp. Opening is what gets counted against the item.
import { useMemo, useState, type ReactNode } from "react"
import { Copy, MessageCircle } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { useAuth } from "@/contexts/AuthContext"
import {
  useRecordWhatsAppMessage,
  useWhatsAppRecipients,
  useWhatsAppContactNumber,
} from "@/hooks/useWhatsAppMessages"
import {
  DRAFT_PURPOSES,
  buildWhatsAppDraft,
  buildWhatsAppUrl,
  type ContactRole,
  type DraftItem,
  type DraftPurpose,
} from "@/lib/whatsappDraft"
import type { WhatsAppRecipient } from "@/types/whatsappMessage.types"

interface PanelProps {
  name: string
  /** Their WhatsApp number (international format). Missing = the message can only be copied. */
  phone?: string | null
  role: ContactRole
  item: DraftItem
  /** Their account, when they have one — a customer on a ticket doesn't. */
  recipientUserId?: string | null
  /** Called once WhatsApp has been opened, so the popover can close. */
  onOpened: () => void
}

// The draft and its buttons. Mounted fresh each time a popover opens (and per
// person in the teammate picker), so a draft never carries over to a new message.
function WhatsAppDraftPanel({ name, phone: givenPhone, role, item, recipientUserId, onOpened }: PanelProps) {
  const { user } = useAuth()
  const record = useRecordWhatsAppMessage()
  const purposes = DRAFT_PURPOSES[role]
  const [purpose, setPurpose] = useState<DraftPurpose>(purposes[0].id)
  // The sender's own edits; null = show the generated draft.
  const [edited, setEdited] = useState<string | null>(null)

  const generated = useMemo(
    () => buildWhatsAppDraft({ item, purpose, recipientName: name, senderName: user?.name }),
    [item, purpose, name, user?.name]
  )
  const text = edited ?? generated
  // The page may have no number: it only knows project members' numbers, and
  // whoever sent a ticket in may not have typed one. So ask for this person's.
  // (The teammate picker's numbers already come from the server.)
  const isSubmitter = role === "reporter" && item.ref.type === "feedback"
  const account = useWhatsAppContactNumber(
    item.ref.type,
    item.ref.id,
    recipientUserId ?? null,
    !givenPhone && role !== "teammate" && (isSubmitter || Boolean(recipientUserId))
  )
  const phone = givenPhone || account.data
  const fromAccount = isSubmitter && !givenPhone && Boolean(account.data)
  const url = buildWhatsAppUrl(phone, text)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success("Message copied")
    } catch {
      toast.error("Couldn't copy — select the text and copy it instead")
    }
  }

  // Counts toward the item's tally. Fire and forget: WhatsApp is already opening,
  // and a failure only means this one isn't counted.
  const opened = () => {
    record.mutate({
      type: item.ref.type,
      id: item.ref.id,
      recipientUserId: recipientUserId ?? null,
      recipientName: recipientUserId ? null : name,
      purpose,
    })
    onOpened()
  }

  return (
    <div className="space-y-3">
      <div>
        <p className="text-sm font-medium">Message {name} on WhatsApp</p>
        <p className="text-xs text-muted-foreground">
          {url
            ? `Opens WhatsApp with this draft for ${phone}${fromAccount ? " (from their account)" : ""}. You press send.`
            : "Review the draft, then send it your way."}
        </p>
      </div>

      {!url && !account.isLoading && (
        <p
          className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300"
          data-cy="whatsapp-no-number"
        >
          {phone
            ? `${name}'s number (${phone}) doesn't look like a WhatsApp number.`
            : account.isError
              ? `We couldn't check for ${name}'s WhatsApp number.`
              : isSubmitter
                ? `${name} gave no WhatsApp number with this ticket, and we couldn't match it to an account that has one.`
                : `We have no WhatsApp number for ${name}. They may not have added one to their account.`}{" "}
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
            <a href={url} target="_blank" rel="noopener noreferrer" onClick={opened} data-cy="whatsapp-open">
              <MessageCircle className="mr-1 size-4" /> Open WhatsApp
            </a>
          </Button>
        ) : (
          <Button size="sm" disabled data-cy="whatsapp-open">
            <MessageCircle className="mr-1 size-4" /> Open WhatsApp
          </Button>
        )}
      </div>
    </div>
  )
}

interface ContactProps {
  name: string
  /** Their WhatsApp number (international format). Missing = the message can only be copied. */
  phone?: string | null
  role: ContactRole
  item: DraftItem
  /** Their account id — so you aren't offered a message to yourself, and the tally knows who it was for. */
  userId?: string
  /** A deactivated account can't be messaged about work. */
  deactivated?: boolean
  /** What to show as the clickable text; defaults to the name. */
  children?: ReactNode
}

/** A person's name that opens a drafted WhatsApp message about the item they're on. */
export function WhatsAppContact({ name, phone, role, item, userId, deactivated, children }: ContactProps) {
  const { user } = useAuth()
  const [open, setOpen] = useState(false)

  const label = children ?? name
  // Nothing to say to yourself, or to a deactivated account.
  if (deactivated || (userId && user?.id === userId)) return <>{label}</>

  return (
    <Popover open={open} onOpenChange={setOpen}>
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
      <PopoverContent align="start" className="w-[min(26rem,calc(100vw-2rem))]" data-cy="whatsapp-popover">
        <WhatsAppDraftPanel
          name={name}
          phone={phone}
          role={role}
          item={item}
          recipientUserId={userId}
          onOpened={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  )
}

interface TeammateProps {
  item: DraftItem
}

const ROLE_SUFFIX: Record<WhatsAppRecipient["role"], string> = {
  admin: " · admin",
  team_lead: " · team lead",
  member: "",
  viewer: "",
}

/**
 * A button for admins and team leads: message anyone on the project about this
 * item, including before it is assigned to anyone. Not shown to other members.
 * The list comes from the server because it must include administrators, who can
 * open every project without being one of its members.
 */
export function WhatsAppTeammate({ item }: TeammateProps) {
  const [open, setOpen] = useState(false)
  const [memberId, setMemberId] = useState("")
  const { data: others = [], isLoading, isError, refetch } = useWhatsAppRecipients(item.ref.type, item.ref.id, open)
  const member = others.find((m) => m.id === memberId)

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setMemberId("")
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="outline" data-cy="whatsapp-teammate" title="Message a teammate on WhatsApp about this">
          <MessageCircle className="mr-1 size-4 text-emerald-600" /> WhatsApp
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(26rem,calc(100vw-2rem))] space-y-3" data-cy="whatsapp-teammate-popover">
        {isLoading ? (
          <p className="text-sm text-muted-foreground" data-cy="whatsapp-teammate-loading">Loading the team…</p>
        ) : isError ? (
          <div className="space-y-2" data-cy="whatsapp-teammate-error">
            <p className="text-sm text-destructive">Couldn't load who is on this project.</p>
            <Button type="button" size="sm" variant="outline" onClick={() => refetch()}>
              Try again
            </Button>
          </div>
        ) : others.length === 0 ? (
          <p className="text-sm text-muted-foreground">There is nobody else on this project to message yet.</p>
        ) : (
          <>
            <div className="space-y-1.5">
              <p className="text-sm font-medium">Message a teammate</p>
              <Select value={memberId} onValueChange={setMemberId}>
                <SelectTrigger className="w-full" aria-label="Teammate" data-cy="whatsapp-teammate-select">
                  <SelectValue placeholder="Pick who to message" />
                </SelectTrigger>
                <SelectContent>
                  {others.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.name}
                      {ROLE_SUFFIX[m.role]}
                      {m.phoneNumber ? "" : " · no number"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {member && (
              <WhatsAppDraftPanel
                key={member.id}
                name={member.name}
                phone={member.phoneNumber}
                role="teammate"
                item={item}
                recipientUserId={member.id}
                onOpened={() => setOpen(false)}
              />
            )}
          </>
        )}
      </PopoverContent>
    </Popover>
  )
}
