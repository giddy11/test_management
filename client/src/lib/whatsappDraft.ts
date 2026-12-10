// lib/whatsappDraft.ts — drafts the WhatsApp message a teammate sends about a bug,
// feature request or ticket, and builds the click-to-chat link that opens it.
//
// Pure functions, no UI: WhatsAppContact is the only caller that renders anything.
// The text is written for the person reading it on a phone — a short lead-in, the
// facts that identify the item, a trimmed description and a link back to it.
import { FEATURE_REQUEST_STATUS_META } from "@/lib/enums"
import {
  FEEDBACK_SEVERITY_LABELS,
  FEEDBACK_STATUS_LABELS,
  FEEDBACK_TYPE_LABELS,
  type Feedback,
} from "@/types/feedback.types"
import type { Bug } from "@/types/bug.types"
import type { FeatureRequest } from "@/types/featureRequest.types"

/**
 * Who the message is for: the person who raised the item, the one working on it, or
 * any other teammate on the project (picked by an admin or lead, e.g. before the
 * item has been assigned to anyone).
 */
export type ContactRole = "reporter" | "assignee" | "teammate"
export type DraftPurpose = "details" | "update" | "assigned" | "progress" | "look" | "input"

/** What the sender can be after, per recipient. The first is the default. */
export const DRAFT_PURPOSES: Record<ContactRole, { id: DraftPurpose; label: string }[]> = {
  reporter: [
    { id: "details", label: "Ask for details" },
    { id: "update", label: "Share an update" },
  ],
  assignee: [
    { id: "assigned", label: "Ask them to take a look" },
    { id: "progress", label: "Check on progress" },
  ],
  teammate: [
    { id: "look", label: "Ask them to take a look" },
    { id: "input", label: "Ask for their input" },
  ],
}

export type DraftKind = "bug" | "feature request" | "ticket"

/** Which table the item lives in — how the server finds it to tally messages. */
export type DraftItemType = "bug" | "feature_request" | "feedback"

export interface DraftItem {
  kind: DraftKind
  /** What the tally of WhatsApp messages is kept against. */
  ref: { type: DraftItemType; id: string }
  /** Reference code, e.g. BF-20260610-001. */
  code: string
  title: string
  project?: string | null
  /** Absolute link back to the item. */
  link: string
  /** Short "Label: value" lines, in order. Empty values are left out. */
  facts: [label: string, value: string | number | null | undefined][]
  /** Longer text, most important first. Each is trimmed, and later ones dropped if the message runs long. */
  sections: { label: string; text?: string | null; list?: string[] }[]
}

// A wa.me link carries the whole message in its address; this keeps it well
// inside what browsers and WhatsApp accept while still saying plenty.
const MAX_MESSAGE = 1800
const MAX_SECTION = 320
const MAX_LIST_ITEMS = 5

function clip(text: string, max: number): string {
  const clean = text.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim()
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean
}

// WhatsApp turns *text* into bold; a stray asterisk in a title would break it.
const plain = (s: string) => s.replace(/\*/g, "").trim()

function leadIn(kind: DraftKind, purpose: DraftPurpose): string {
  switch (purpose) {
    case "details":
      return `I need a bit more detail on this ${kind} you raised:`
    case "update":
      return `Here's a quick update on the ${kind} you raised:`
    case "assigned":
      return `This ${kind} is assigned to you. Could you take a look?`
    case "progress":
      return `Checking in on this ${kind}. How is it going?`
    case "look":
      return `Could you take a look at this ${kind}?`
    case "input":
      return `I'd like your input on this ${kind}:`
  }
}

export function buildWhatsAppDraft(args: {
  item: DraftItem
  purpose: DraftPurpose
  recipientName: string
  senderName?: string | null
}): string {
  const { item, purpose, recipientName, senderName } = args
  const first = plain(recipientName).split(/\s+/)[0]

  const head = [
    `Hi${first ? ` ${first}` : ""},`,
    "",
    leadIn(item.kind, purpose),
    "",
    `*${plain(item.code)} · ${plain(item.title)}*`,
  ]
  if (item.project) head.push(`Project: ${item.project}`)
  for (const [label, value] of item.facts) {
    if (value !== null && value !== undefined && String(value).trim() !== "") head.push(`${label}: ${value}`)
  }

  const tail = ["", `Open it: ${item.link}`]
  if (senderName?.trim()) tail.push("", `Thanks, ${senderName.trim()}`)
  const tailText = tail.join("\n")

  let body = head.join("\n")
  for (const section of item.sections) {
    const text = section.list?.length
      ? section.list
          .slice(0, MAX_LIST_ITEMS)
          .map((entry, i) => `${i + 1}. ${clip(entry, 140)}`)
          .concat(section.list.length > MAX_LIST_ITEMS ? [`…and ${section.list.length - MAX_LIST_ITEMS} more`] : [])
          .join("\n")
      : section.text
        ? clip(section.text, MAX_SECTION)
        : ""
    if (!text) continue
    const block = `\n\n*${section.label}*\n${text}`
    // Whatever doesn't fit is left out rather than cut mid-sentence; the link has the rest.
    if (body.length + block.length + tailText.length > MAX_MESSAGE) continue
    body += block
  }

  return `${body}\n${tailText}`
}

/** Digits only, as wa.me wants them — or null when it can't be a phone number. */
export function whatsappDigits(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/\D/g, "")
  return digits.length >= 7 && digits.length <= 15 ? digits : null
}

// wa.me, not web.whatsapp.com/send: it is WhatsApp's own click-to-chat link and
// works on phones, WhatsApp Desktop and WhatsApp Web alike (the web address only
// works with a session already signed in, and drops the text otherwise).
export function buildWhatsAppUrl(phone: string | null | undefined, text: string): string | null {
  const digits = whatsappDigits(phone)
  return digits ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}` : null
}

// ── Items ─────────────────────────────────────────────────────────────────────

const origin = () => window.location.origin

export function bugDraftItem(bug: Bug, projectName?: string | null): DraftItem {
  return {
    kind: "bug",
    ref: { type: "bug", id: bug.id },
    code: bug.referenceCode,
    title: bug.title,
    project: projectName,
    link: `${origin()}/projects/${bug.projectId}/bugs/ref/${bug.referenceCode}`,
    facts: [
      ["Status", bug.status],
      ["Severity", bug.severity],
      ["Priority", bug.priority],
      ["Reported by", bug.reportedBy?.name],
      ["Assigned to", bug.assignedTo?.name],
    ],
    sections: [
      { label: "Description", text: bug.description },
      { label: "Steps to reproduce", list: bug.stepsToReproduce },
      { label: "Expected", text: bug.expectedBehavior },
      { label: "Actual", text: bug.actualBehavior },
      { label: "Environment", text: bug.environment },
    ],
  }
}

export function featureRequestDraftItem(request: FeatureRequest, projectName?: string | null): DraftItem {
  return {
    kind: "feature request",
    ref: { type: "feature_request", id: request.id },
    code: request.referenceCode,
    title: request.title,
    project: projectName,
    link: `${origin()}/projects/${request.projectId}/feature-requests/ref/${request.referenceCode}`,
    facts: [
      ["Status", FEATURE_REQUEST_STATUS_META[request.status].label],
      ["Priority", request.priority],
      ["Category", request.category],
      ["Module", request.module],
      ["Submitted by", request.submittedBy?.name],
      ["Assigned to", request.assignedTo?.name],
    ],
    sections: [
      { label: "Description", text: request.description },
      { label: "Team response", text: request.adminResponse },
    ],
  }
}

export function ticketDraftItem(ticket: Feedback, projectName?: string | null): DraftItem {
  return {
    kind: "ticket",
    ref: { type: "feedback", id: ticket.id },
    code: ticket.ticketCode,
    title: ticket.title,
    project: projectName ?? ticket.projectName,
    link: `${origin()}/projects/${ticket.projectId}?tab=feedback&ticket=${encodeURIComponent(ticket.ticketCode)}`,
    facts: [
      ["Status", FEEDBACK_STATUS_LABELS[ticket.status]],
      ["Type", FEEDBACK_TYPE_LABELS[ticket.type]],
      ["Severity", ticket.severity ? FEEDBACK_SEVERITY_LABELS[ticket.severity] : null],
      ["From", ticket.clientCompanyName ? `${ticket.submitterName} (${ticket.clientCompanyName})` : ticket.submitterName],
      ["Assigned to", ticket.assignees.map((a) => a.name).join(", ")],
    ],
    sections: [
      { label: "Description", text: ticket.description },
      { label: "Reopened because", text: ticket.reopenReason },
    ],
  }
}
