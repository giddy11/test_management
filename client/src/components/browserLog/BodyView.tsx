// components/browserLog/BodyView.tsx — a request or response body from the
// browser log: JSON as a tree you can fold, form fields as a table, anything
// else as text. "Use this body" hands it over ready to use: formatted JSON,
// one line, a TypeScript type, or a .json file. JSON the extension cut short is
// closed off at its last whole value, so it still parses.
import { useMemo, useState, type ReactNode } from "react"
import { Braces, ChevronDown, Copy, Download, FileCode2, Minimize2, WrapText } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { asTypeScript, bodyShape } from "@/lib/browserLog"
import { cn } from "@/lib/utils"
import { copyText, downloadText } from "./actions"

interface Props {
  text: string | undefined
  cut?: boolean
  empty: string
  /** For the TypeScript type and the file: "RequestBody", "ResponseBody". */
  typeName: string
  fileName: string
}

export function BodyView({ text, cut, empty, typeName, fileName }: Props) {
  const shape = useMemo(() => (text ? bodyShape(text) : null), [text])
  const [raw, setRaw] = useState(false)

  if (!text || !shape) return <p className="py-6 text-center text-sm text-muted-foreground">{empty}</p>

  const json = shape.kind === "json" ? shape.value : shape.kind === "form" ? Object.fromEntries(shape.fields) : undefined
  const pretty = json !== undefined ? JSON.stringify(json, null, 2) : shape.kind === "loose-json" ? shape.text : text
  const kindLabel = shape.kind === "form" ? "Form data" : shape.kind === "text" ? "Text" : "JSON"

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">
          {kindLabel} · {text.length.toLocaleString()} characters
        </span>
        {cut && (
          <span
            className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400"
            title={
              shape.kind === "json" && shape.repaired
                ? "The extension keeps a short copy of each body. The end was closed off at the last whole value, so what's shown parses: everything after that is missing."
                : "The extension keeps a short copy of each body"
            }
          >
            {shape.kind === "json" && shape.repaired ? "cut short · closed off so it parses" : "cut short"}
          </span>
        )}
        <div className="ml-auto flex gap-1">
          {shape.kind !== "text" && (
            <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setRaw((r) => !r)} data-cy="body-raw-toggle">
              {raw ? <Braces className="mr-1 size-3.5" /> : <WrapText className="mr-1 size-3.5" />}
              {raw ? "Formatted" : "As recorded"}
            </Button>
          )}
          {json === undefined ? (
            <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => copyText(pretty, "Body")}>
              <Copy className="mr-1 size-3.5" /> Copy
            </Button>
          ) : (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" size="sm" variant="secondary" className="h-7 px-2 text-xs" data-cy="use-body">
                  <Copy className="mr-1 size-3.5" /> Use this body <ChevronDown className="ml-1 size-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuLabel className="text-xs text-muted-foreground">
                  {shape.kind === "form" ? "The form fields, as JSON" : "Ready to paste"}
                </DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => copyText(pretty, "Formatted JSON")}>
                  <Braces /> Copy formatted JSON
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => copyText(JSON.stringify(json), "JSON on one line")}>
                  <Minimize2 /> Copy on one line
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => copyText(asTypeScript(json, typeName), "TypeScript type")}>
                  <FileCode2 /> Copy as a TypeScript type
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => downloadText(`${pretty}\n`, fileName, "application/json")}>
                  <Download /> Download {fileName}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>
      <div className="max-h-[45dvh] overflow-auto rounded-md border bg-muted/30 p-3 pl-5 font-mono text-xs leading-relaxed" data-cy="body-view">
        {raw || shape.kind === "text" ? (
          <pre className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{text}</pre>
        ) : shape.kind === "json" ? (
          <>
            <JsonNode value={shape.value} depth={0} />
            {shape.repaired && <div className="mt-1 text-amber-700 dark:text-amber-400">… the rest wasn't recorded</div>}
          </>
        ) : shape.kind === "loose-json" ? (
          <pre className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
            <Highlighted text={shape.text} />
            <span className="text-muted-foreground"> …</span>
          </pre>
        ) : (
          <table className="w-full">
            <tbody>
              {shape.fields.map(([k, v], i) => (
                <tr key={`${k}-${i}`} className="align-top">
                  <td className="pr-3 text-sky-700 dark:text-sky-400">{k}</td>
                  <td className="break-words [overflow-wrap:anywhere]">
                    <Highlighted text={v} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}

// "[hidden]" and "[hidden token]" stand out, so nobody mistakes them for the real value.
function Highlighted({ text }: { text: string }) {
  const parts = text.split(/(\[hidden[^\]]*\])/g)
  return (
    <>
      {parts.map((p, i) =>
        /^\[hidden/.test(p) ? (
          <span key={i} className="rounded bg-muted px-1 text-muted-foreground" title="Hidden by the extension">
            {p}
          </span>
        ) : (
          p
        )
      )}
    </>
  )
}

function Scalar({ value }: { value: unknown }) {
  if (value === null) return <span className="text-muted-foreground">null</span>
  if (typeof value === "string")
    return (
      <span className="break-words text-emerald-700 [overflow-wrap:anywhere] dark:text-emerald-400">
        "<Highlighted text={value} />"
      </span>
    )
  if (typeof value === "number") return <span className="text-violet-700 dark:text-violet-400">{value}</span>
  if (typeof value === "boolean") return <span className="text-amber-700 dark:text-amber-400">{String(value)}</span>
  return <span>{String(value)}</span>
}

// Objects and arrays fold. Deep or long ones start folded, so a big answer opens
// at a readable size.
function JsonNode({ value, depth, name }: { value: unknown; depth: number; name?: string }) {
  const label = name != null && <span className="text-sky-700 dark:text-sky-400">{name}: </span>
  if (value === null || typeof value !== "object")
    return (
      <div className={cn(depth > 0 && "pl-4")}>
        {label}
        <Scalar value={value} />
      </div>
    )
  const isArray = Array.isArray(value)
  const entries = isArray ? (value as unknown[]).map((v, i) => [String(i), v] as const) : Object.entries(value as Record<string, unknown>)
  const [open, close] = isArray ? ["[", "]"] : ["{", "}"]
  if (entries.length === 0)
    return (
      <div className={cn(depth > 0 && "pl-4")}>
        {label}
        <span className="text-muted-foreground">{open + close}</span>
      </div>
    )
  return <Folding label={label} open={open} close={close} entries={entries} isArray={isArray} depth={depth} />
}

function Folding({
  label,
  open,
  close,
  entries,
  isArray,
  depth,
}: {
  label: ReactNode
  open: string
  close: string
  entries: (readonly [string, unknown])[]
  isArray: boolean
  depth: number
}) {
  const [expanded, setExpanded] = useState(depth < 2 && entries.length <= 50)
  const count = `${entries.length} ${isArray ? (entries.length === 1 ? "item" : "items") : entries.length === 1 ? "key" : "keys"}`
  return (
    <div className={cn(depth > 0 && "pl-4")}>
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        aria-expanded={expanded}
        className="relative rounded-sm text-left hover:bg-muted/60"
      >
        <ChevronDown className={cn("absolute top-0.5 -left-3.5 size-3 text-muted-foreground transition-transform", !expanded && "-rotate-90")} />
        {label}
        <span className="text-muted-foreground">
          {open}
          {!expanded && ` ${count} ${close}`}
        </span>
      </button>
      {expanded && (
        <>
          {entries.map(([k, v]) => (
            <JsonNode key={k} name={isArray ? undefined : k} value={v} depth={depth + 1} />
          ))}
          <div className="text-muted-foreground">{close}</div>
        </>
      )}
    </div>
  )
}
