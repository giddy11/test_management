// components/browserLog/AgentPromptMenu.tsx — Prompt Studio's buttons
// (FR-20261208-422): "Copy agent prompt" for the most fitting kind, and a menu
// with the other kinds that fit and "Open in VS Code", which hands the prompt to
// the ServiceDesk4u VS Code extension (and so the editor's chat). The prompt is
// built only when a button is pressed, from whatever is known at that moment
// (an AI explanation given since, for instance), and is always copied too, so
// it can be pasted into Claude Code, Cursor, Windsurf or any chat.
import { Bot, ChevronDown, Code2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { PROMPT_KINDS, type PromptKind } from "@/lib/agentPrompt"
import { cn } from "@/lib/utils"
import { copyText, openInVsCode } from "./actions"

export function AgentPromptMenu({
  kinds,
  build,
  size = "sm",
  dataCy = "agent-prompt",
  label = "Copy agent prompt",
}: {
  // The kinds that fit, the first one first: it's the main button.
  kinds: PromptKind[]
  build: (kind: PromptKind) => string
  size?: "md" | "sm" | "xs"
  dataCy?: string
  label?: string
}) {
  const first = kinds[0]
  if (!first) return null
  const h = size === "xs" ? "h-6 px-2 text-[11px]" : size === "sm" ? "h-7 px-2 text-xs" : ""
  const icon = size === "xs" ? "size-3" : size === "sm" ? "size-3.5" : "size-4"

  return (
    <div className="inline-flex" data-cy={dataCy}>
      <Button
        type="button"
        size={size === "md" ? "default" : "sm"}
        variant="outline"
        className={cn(h, "rounded-r-none")}
        title={`${PROMPT_KINDS[first].label}: a ready prompt with the evidence, expected and actual behaviour and testing requirements, for Claude Code, Cursor, Copilot…`}
        onClick={() => copyText(build(first), "Agent prompt")}
        data-cy={`${dataCy}-copy`}
      >
        <Bot className={cn("mr-1", icon)} /> {label}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" size={size === "md" ? "default" : "sm"} variant="outline" className={cn(h, "rounded-l-none border-l-0 px-2")} aria-label="More agent prompts" data-cy={`${dataCy}-more`}>
            <ChevronDown className={icon} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-72">
          <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Copy a prompt for your coding agent</DropdownMenuLabel>
          {kinds.map((k) => (
            <DropdownMenuItem key={k} onSelect={() => copyText(build(k), "Agent prompt")} data-cy={`${dataCy}-${k}`}>
              <span className="mr-2" aria-hidden>
                {PROMPT_KINDS[k].icon}
              </span>
              <span className="flex flex-col">
                <span>{PROMPT_KINDS[k].label}</span>
                <span className="text-[11px] text-muted-foreground">{PROMPT_KINDS[k].description}</span>
              </span>
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => openInVsCode(build(first), first)} data-cy={`${dataCy}-vscode`}>
            <Code2 className="mr-2 size-3.5" />
            <span className="flex flex-col">
              <span>Open in VS Code</span>
              <span className="text-[11px] text-muted-foreground">{PROMPT_KINDS[first].label}, in the editor's chat (ServiceDesk4u extension)</span>
            </span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
