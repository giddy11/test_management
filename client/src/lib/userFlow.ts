// lib/userFlow.ts — the user flow the AI writes from a flow video's transcript.
import { stamp } from "@/lib/transcript"
import { pictureHtml } from "@/lib/shots"
import type { FlowVideoUserFlow, UserFlowStep } from "@/types/flowVideo.types"

// What a flow needs to be shown or copied. The public page gets the same without
// the notes for the team (`toCheck`).
export type UserFlowContent = Pick<FlowVideoUserFlow, "title" | "summary" | "before" | "steps" | "tips"> & { toCheck?: string[] }

// The step being shown at `seconds` into the video: the last one that has begun.
// -1 before the first, or when no step has a time (nothing to follow along with).
export function activeStep(steps: UserFlowStep[], seconds: number): number {
  let found = -1
  let lastAt = -1
  steps.forEach((step, i) => {
    if (step.at !== null && step.at <= seconds && step.at >= lastAt) {
      found = i
      lastAt = step.at
    }
  })
  return found
}

const note = (videoTitle: string) => `Written by AI from the transcript of the video "${videoTitle}". Check it against the video.`

// The flow as Markdown, to paste into a ticket, a wiki or a README. For Word or
// Google Docs use the formatted copy instead (userFlowHtml), where these symbols
// would show as they are.
export function userFlowMarkdown(flow: UserFlowContent, videoTitle: string): string {
  const list = (items: string[]) => items.map((item) => `- ${item}`).join("\n")
  const steps = flow.steps
    .map((step, i) => {
      const lines = [`${i + 1}. **${step.title}**${step.at !== null ? ` _(${stamp(step.at)})_` : ""}`]
      if (step.detail) lines.push(`   ${step.detail.replace(/\n+/g, "\n   ")}`)
      if (step.expected) lines.push(`   _You should see:_ ${step.expected.replace(/\n+/g, " ")}`)
      return lines.join("\n")
    })
    .join("\n")
  return [
    `# ${flow.title}`,
    flow.summary,
    flow.before.length ? `## Before you start\n${list(flow.before)}` : "",
    `## Steps\n${steps}`,
    flow.tips.length ? `## Tips\n${list(flow.tips)}` : "",
    flow.toCheck?.length ? `## To check\n${list(flow.toCheck)}` : "",
    `_${note(videoTitle)}_`,
  ]
    .filter(Boolean)
    .join("\n\n")
}

// The flow as plain text with no markup characters at all: what lands in a place
// that can't take formatting (a text field, a code editor) when the formatted copy
// is pasted there.
export function userFlowText(flow: UserFlowContent, videoTitle: string): string {
  const list = (items: string[]) => items.map((item) => `• ${item}`).join("\n")
  const steps = flow.steps
    .map((step, i) => {
      const lines = [`${i + 1}. ${step.title}${step.at !== null ? ` (${stamp(step.at)})` : ""}`]
      if (step.detail) lines.push(`   ${step.detail.replace(/\n+/g, "\n   ")}`)
      if (step.expected) lines.push(`   You should see: ${step.expected.replace(/\n+/g, " ")}`)
      return lines.join("\n")
    })
    .join("\n")
  return [
    flow.title,
    flow.summary,
    flow.before.length ? `Before you start\n${list(flow.before)}` : "",
    `Steps\n${steps}`,
    flow.tips.length ? `Tips\n${list(flow.tips)}` : "",
    flow.toCheck?.length ? `To check\n${list(flow.toCheck)}` : "",
    note(videoTitle),
  ]
    .filter(Boolean)
    .join("\n\n")
}

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
const lines = (text: string) => escapeHtml(text).replace(/\n+/g, "<br>")

// The flow as a formatted document (title, headings, a numbered list, bold): put on
// the clipboard as HTML so Word, Google Docs and email show it formatted, with
// none of the Markdown symbols. Plain tags only, which every editor reads.
// `pictures`, when given, says which pictures go under each step (by its index): the
// click screenshots taken during it.
export function userFlowHtml(flow: UserFlowContent, videoTitle: string, pictures?: (step: number) => { src: string; alt: string }[]): string {
  const list = (items: string[]) => `<ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`
  const steps = flow.steps
    .map((step, i) => {
      const time = step.at !== null ? ` <em style="color:#666666">(${stamp(step.at)})</em>` : ""
      return [
        "<li>",
        `<p><strong>${escapeHtml(step.title)}</strong>${time}</p>`,
        step.detail ? `<p>${lines(step.detail)}</p>` : "",
        step.expected ? `<p><em>You should see:</em> ${lines(step.expected)}</p>` : "",
        ...(pictures?.(i) ?? []).map((p) => pictureHtml(p.src, p.alt)),
        "</li>",
      ].join("")
    })
    .join("")
  return [
    `<h1>${escapeHtml(flow.title)}</h1>`,
    flow.summary ? `<p>${lines(flow.summary)}</p>` : "",
    flow.before.length ? `<h2>Before you start</h2>${list(flow.before)}` : "",
    `<h2>Steps</h2><ol>${steps}</ol>`,
    flow.tips.length ? `<h2>Tips</h2>${list(flow.tips)}` : "",
    flow.toCheck?.length ? `<h2>To check</h2>${list(flow.toCheck)}` : "",
    `<p><em style="color:#666666">${escapeHtml(note(videoTitle))}</em></p>`,
  ].join("")
}
