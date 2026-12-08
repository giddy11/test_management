// components/browserLog/actions.ts — small helpers the inspector's parts share.
import { toast } from "sonner"
import { vscodePromptLink, type PromptKind } from "@/lib/agentPrompt"

export function copyText(text: string, what: string) {
  navigator.clipboard.writeText(text).then(
    () => toast.success(`${what} copied`),
    () => toast.error("Couldn't copy: the browser blocked the clipboard")
  )
}

export function downloadText(text: string, fileName: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement("a")
  a.href = url
  a.download = fileName
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const clockTime = (t: number) =>
  new Date(t).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit", fractionalSecondDigits: 3 } as Intl.DateTimeFormatOptions)

/** Copies the prompt and opens it in VS Code through the ServiceDesk4u extension. */
export function openInVsCode(prompt: string, kind: PromptKind) {
  const link = vscodePromptLink(prompt, kind)
  navigator.clipboard.writeText(prompt).catch(() => undefined)
  if (!link) {
    toast.info("Prompt copied", { description: "It's too long to open in VS Code directly: paste it into your agent's chat." })
    return
  }
  const a = document.createElement("a")
  a.href = link
  a.rel = "noopener"
  a.click()
  toast.success("Opening in VS Code", {
    description: "It's also on your clipboard. Needs the ServiceDesk4u VS Code extension; otherwise paste it into your agent.",
  })
}
