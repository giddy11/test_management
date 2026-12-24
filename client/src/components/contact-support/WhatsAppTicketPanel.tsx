// components/contact-support/WhatsAppTicketPanel.tsx
// WhatsAppChatPanel plus a hand-off that also logs a ticket — shared by
// ServiceDesk4u's own in-app widget (ContactSupportWidget) and the embeddable one
// (WhatsAppWidgetPage). Collects the message (and any files) first, then a
// topic and who's writing — name, email and phone, all optional (name and email are skipped
// when the caller already knows them). On send it logs the ticket first, then
// opens WhatsApp with the message and the ticket's reference pre-filled; if
// there's an email, the server sends it the usual "received" confirmation.
//
// Files are stored on the ticket: a wa.me link carries text only, so the
// WhatsApp message just says how many there are.
//
// A failed ticket never blocks the hand-off: WhatsApp still opens, just
// without a reference — reaching support matters more than the record.
//
// "Already have a ticket?" switches to WhatsAppTicketLookup, where someone
// who's already written in can read and reply to their ticket's conversation.
import { useEffect, useId, useState } from "react"
import { CheckCircle2, ExternalLink, Paperclip } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { WhatsAppChatPanel, WHATSAPP_FIELD_CLASS } from "@/components/contact-support/WhatsAppChatPanel"
import { WhatsAppTicketLookup } from "@/components/contact-support/WhatsAppTicketLookup"
import { ATTACHMENT_ACCEPT, ATTACHMENT_HINT, addPickedFiles } from "@/components/contact-support/whatsAppAttachments"
import { cn } from "@/lib/utils"
import {
  FEEDBACK_TYPE_LABELS,
  type FeedbackType,
  type WhatsAppTicketPayload,
  type WhatsAppTicketResult,
} from "@/types/feedback.types"
import { LinkedText } from "@/components/shared/LinkedText"

// Matches the server's message limit (whatsAppTicketSchema / serviceDesk4uSupportTicketSchema).
const MAX_MESSAGE_LEN = 4000
const MAX_PAGE_URL_LEN = 500
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const E164_REGEX = /^\+[1-9]\d{6,14}$/
const TOPICS: FeedbackType[] = ["complaint", "compliment", "bug", "feature_request"]
// Remembers an embed visitor's name/email/phone for their next message —
// a per-browser convenience only, so every read/write tolerates failure.
const CONTACT_STORAGE_KEY = "tm_whatsapp_widget_contact"

const FIELD_CLASS = WHATSAPP_FIELD_CLASS

export interface SenderDetails {
  name: string
  email: string
  phone: string
}

interface Props {
  title: string
  /** The WhatsApp number the message is handed off to. */
  phoneNumber: string
  onClose: () => void
  createTicket: (payload: WhatsAppTicketPayload) => Promise<WhatsAppTicketResult>
  /** Who's writing, when the caller already knows (a signed-in user) — hides the name/email fields. */
  knownSender?: { name: string; email: string; phone?: string | null }
  /** One line naming who's writing and from where, put above the message in WhatsApp. */
  describeSender: (sender: SenderDetails) => string
  /** The page the person was on — added to the ticket as context. */
  pageUrl?: string
  placeholder?: string
}

// wa.me (not web.whatsapp.com/send) on every platform — it's WhatsApp's own
// universal click-to-chat link and redirects correctly on desktop (an
// interstitial that hands off to WhatsApp Web/Desktop) even when the browser
// has no WhatsApp Web session yet. web.whatsapp.com/send only works with an
// already-logged-in session — otherwise it just shows the generic QR login
// screen and silently drops the phone/text params.
function buildWhatsAppUrl(phoneNumber: string, message: string) {
  const digits = phoneNumber.replace(/\D/g, "")
  const text = encodeURIComponent(message)
  return `https://wa.me/${digits}?text=${text}`
}

const countFiles = (n: number) => `${n} file${n === 1 ? "" : "s"}`

function loadSavedContact(): Partial<SenderDetails> {
  try {
    const raw = localStorage.getItem(CONTACT_STORAGE_KEY)
    return raw ? (JSON.parse(raw) as Partial<SenderDetails>) : {}
  } catch {
    return {}
  }
}

function saveContact(contact: SenderDetails) {
  try {
    localStorage.setItem(CONTACT_STORAGE_KEY, JSON.stringify(contact))
  } catch {
    // Storage blocked (private window, embedded third-party context) — just
    // means the visitor retypes their details next time.
  }
}

export function WhatsAppTicketPanel({
  title,
  phoneNumber,
  onClose,
  createTicket,
  knownSender,
  describeSender,
  pageUrl,
  placeholder = "Type your message",
}: Props) {
  const fieldId = useId()
  const [lookingUp, setLookingUp] = useState(false)
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [phone, setPhone] = useState(knownSender?.phone ?? "")
  const [topic, setTopic] = useState<FeedbackType>("complaint")
  const [message, setMessage] = useState("")
  const [files, setFiles] = useState<File[]>([])
  const [fileError, setFileError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState<{
    message: string
    fileNames: string[]
    /** How many of those files are now on the ticket. */
    savedFiles: number
    email: string
    ticketCode: string | null
    url: string
    opened: boolean
  } | null>(null)

  useEffect(() => {
    if (knownSender) return
    const saved = loadSavedContact()
    if (saved.name) setName(saved.name)
    if (saved.email) setEmail(saved.email)
    if (saved.phone) setPhone(saved.phone)
  }, [knownSender])

  const senderName = knownSender?.name ?? name.trim()
  const senderEmail = knownSender?.email ?? email.trim()
  // Typed with spaces/dashes is fine — only the digits and the leading + count.
  const normalisedPhone = phone.replace(/[\s()-]/g, "")
  const emailInvalid = !knownSender && email.trim() !== "" && !EMAIL_REGEX.test(email.trim())
  const phoneInvalid = normalisedPhone !== "" && !E164_REGEX.test(normalisedPhone)
  // Nothing about the sender is required, but what's typed must be usable.
  const detailsValid = !emailInvalid && !phoneInvalid

  const handleSend = async () => {
    const trimmed = message.trim()
    if (!detailsValid || !trimmed || sending) return
    const sender: SenderDetails = { name: senderName, email: senderEmail, phone: normalisedPhone }

    // Opened right away, inside the click — a window.open after the await
    // below would be blocked as a popup by most browsers (Safari always).
    // Pointed at WhatsApp once the ticket exists; cut off from this page
    // first, same as noopener would (which can't be used here — it makes
    // window.open return null, leaving nothing to point anywhere later).
    const waWindow = window.open("", "_blank")
    if (waWindow) waWindow.opener = null
    // An upload can take a while, and the new tab is in front — don't leave it blank.
    if (waWindow && files.length > 0) {
      try {
        waWindow.document.title = "Uploading…"
        waWindow.document.body.textContent = "Uploading your files. WhatsApp opens next…"
      } catch {
        // Only a courtesy — the hand-off works without it.
      }
    }

    setSending(true)
    let ticketCode: string | null = null
    let savedFiles = 0
    try {
      const result = await createTicket({
        type: topic,
        message: trimmed,
        ...(!knownSender && sender.name ? { submitterName: sender.name } : {}),
        ...(!knownSender && sender.email ? { submitterEmail: sender.email } : {}),
        ...(sender.phone ? { submitterPhone: sender.phone } : {}),
        ...(pageUrl ? { pageUrl: pageUrl.slice(0, MAX_PAGE_URL_LEN) } : {}),
        files,
      })
      ticketCode = result.ticketCode
      savedFiles = result.savedFiles
    } catch {
      // Non-fatal — see the header comment. WhatsApp still opens below.
    }

    const header = [ticketCode ? `Ticket ${ticketCode}` : null, describeSender(sender)].filter(Boolean).join(" — ")
    const filesNote = savedFiles > 0 ? `\n\n(${countFiles(savedFiles)} attached to the ticket)` : ""
    const url = buildWhatsAppUrl(phoneNumber, `${header}:\n${trimmed}${filesNote}`)
    if (waWindow) waWindow.location.href = url
    if (!knownSender) saveContact(sender)

    setSending(false)
    setMessage("")
    setFiles([])
    setFileError(null)
    setSent({
      message: trimmed,
      fileNames: files.map((f) => f.name),
      savedFiles,
      email: sender.email,
      ticketCode,
      url,
      opened: Boolean(waWindow),
    })
  }

  if (lookingUp) {
    return (
      <WhatsAppTicketLookup
        title={title}
        onClose={onClose}
        onBack={() => setLookingUp(false)}
        initialEmail={knownSender?.email ?? (email.trim() || undefined)}
      />
    )
  }

  if (sent) {
    const unsavedFiles = sent.fileNames.length - sent.savedFiles
    return (
      <WhatsAppChatPanel
        title={title}
        message=""
        onMessageChange={() => {}}
        onSend={() => {}}
        onClose={onClose}
        maxLength={MAX_MESSAGE_LEN}
        autoFocus={false}
        footer={
          <div className="flex shrink-0 items-center gap-2 bg-[#f0f0f0] p-2">
            <a
              href={sent.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex h-10 flex-1 items-center justify-center gap-2 rounded-full bg-[#25d366] text-sm font-medium text-white transition-colors hover:bg-[#20bd5a]"
            >
              <ExternalLink className="size-4" />
              {sent.opened ? "Open WhatsApp again" : "Open WhatsApp"}
            </a>
            <button
              type="button"
              onClick={() => setSent(null)}
              className="h-10 shrink-0 rounded-full px-4 text-sm text-neutral-700 transition-colors hover:bg-neutral-200"
            >
              New message
            </button>
          </div>
        }
      >
        <div className="ml-auto max-w-[80%] rounded-lg rounded-tr-sm bg-[#dcf8c6] px-3 py-2 text-sm whitespace-pre-wrap break-words text-neutral-800 shadow-sm">
          <LinkedText text={sent.message} />
          {sent.fileNames.map((name, i) => (
            <span key={`${name}-${i}`} className="mt-1 flex items-center gap-1 text-xs text-neutral-600">
              <Paperclip className="size-3 shrink-0" />
              <span className="truncate">{name}</span>
            </span>
          ))}
        </div>
        <div className="max-w-[85%] rounded-lg rounded-tl-sm bg-white px-3 py-2 text-sm text-neutral-800 shadow-sm">
          {sent.ticketCode ? (
            <>
              <p className="flex items-center gap-1.5 font-medium">
                <CheckCircle2 className="size-4 shrink-0 text-[#25d366]" />
                Ticket {sent.ticketCode} logged
              </p>
              <p className="mt-1">
                {sent.email
                  ? `We've emailed a confirmation to ${sent.email} (not in your inbox? check your spam or junk folder).`
                  : "You didn't leave an email, so we can't send you updates."}{" "}
                Your message is ready in WhatsApp with this reference — send it there to carry on the
                conversation.
              </p>
              {sent.savedFiles > 0 && (
                <p className="mt-1">
                  {countFiles(sent.savedFiles)} saved on the ticket, so there's no need to send{" "}
                  {sent.savedFiles === 1 ? "it" : "them"} again in WhatsApp.
                </p>
              )}
              {unsavedFiles > 0 && (
                <p className="mt-1 text-red-600">
                  {countFiles(unsavedFiles)} couldn't be uploaded — please attach{" "}
                  {unsavedFiles === 1 ? "it" : "them"} in WhatsApp instead.
                </p>
              )}
              {/* Looking replies up needs the email the ticket was logged with. */}
              {sent.email && (
                <button
                  type="button"
                  onClick={() => setLookingUp(true)}
                  className="mt-1.5 text-xs font-medium text-[#075e54] underline-offset-2 hover:underline"
                >
                  See replies to your tickets
                </button>
              )}
            </>
          ) : (
            <p>
              We couldn't log a ticket just now, but your message is ready in WhatsApp — send it there and
              we'll pick it up.
              {unsavedFiles > 0 && " Your files weren't uploaded, so please attach them there too."}
            </p>
          )}
        </div>
      </WhatsAppChatPanel>
    )
  }

  return (
    <WhatsAppChatPanel
      title={title}
      message={message}
      onMessageChange={setMessage}
      onSend={handleSend}
      onClose={onClose}
      maxLength={MAX_MESSAGE_LEN}
      placeholder={placeholder}
      // Files alone aren't enough — the ticket's title comes from the message.
      disabled={!detailsValid || !message.trim()}
      sending={sending}
      messageFirst
      attachments={{
        files,
        accept: ATTACHMENT_ACCEPT,
        hint: ATTACHMENT_HINT,
        error: fileError,
        onAdd: (picked) => {
          const next = addPickedFiles(files, picked)
          setFiles(next.files)
          setFileError(next.error)
        },
        onRemove: (i) => {
          setFiles((prev) => prev.filter((_, j) => j !== i))
          setFileError(null)
        },
      }}
    >
      <div className="space-y-3 rounded-lg bg-white p-3 text-sm text-neutral-800 shadow-sm">
        <div className="space-y-1.5">
          <p className="text-xs font-medium">What's this about?</p>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="What's this about?">
            {TOPICS.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTopic(t)}
                aria-pressed={topic === t}
                className={cn(
                  "rounded-full border px-3 py-1 text-xs transition-colors",
                  topic === t
                    ? "border-[#075e54] bg-[#075e54] text-white"
                    : "border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-100"
                )}
              >
                {FEEDBACK_TYPE_LABELS[t]}
              </button>
            ))}
          </div>
        </div>

        {knownSender ? (
          <p className="text-xs text-neutral-600">
            Sending as <span className="font-medium text-neutral-800">{knownSender.name}</span> ({knownSender.email})
          </p>
        ) : (
          <>
            <div className="space-y-1">
              <Label htmlFor={`${fieldId}-name`} className="text-xs">
                Full name <span className="font-normal text-neutral-500">(optional)</span>
              </Label>
              <Input
                id={`${fieldId}-name`}
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={120}
                autoComplete="name"
                className={FIELD_CLASS}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${fieldId}-email`} className="text-xs">
                Email <span className="font-normal text-neutral-500">(optional)</span>
              </Label>
              <Input
                id={`${fieldId}-email`}
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                maxLength={255}
                autoComplete="email"
                aria-invalid={emailInvalid || undefined}
                className={FIELD_CLASS}
              />
              {emailInvalid && <p className="text-[11px] text-red-600">Enter a valid email address.</p>}
            </div>
          </>
        )}

        <div className="space-y-1">
          <Label htmlFor={`${fieldId}-phone`} className="text-xs">
            Phone <span className="font-normal text-neutral-500">(optional)</span>
          </Label>
          <Input
            id={`${fieldId}-phone`}
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+2348012345678"
            maxLength={30}
            autoComplete="tel"
            aria-invalid={phoneInvalid || undefined}
            className={FIELD_CLASS}
          />
          {phoneInvalid && (
            <p className="text-[11px] text-red-600">Use international format, e.g. +2348012345678.</p>
          )}
        </div>

        <p className="text-[11px] text-neutral-500">
          {knownSender
            ? "We'll log a ticket and email you its reference before WhatsApp opens."
            : "We'll log a ticket before WhatsApp opens. Add your email to get its reference and updates."}
        </p>
      </div>

      <button
        type="button"
        onClick={() => setLookingUp(true)}
        className="mx-auto block rounded-full bg-white/70 px-3 py-1 text-xs font-medium text-[#075e54] shadow-sm transition-colors hover:bg-white"
      >
        Already have a ticket? See replies
      </button>
    </WhatsAppChatPanel>
  )
}
