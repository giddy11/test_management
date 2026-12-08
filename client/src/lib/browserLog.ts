// lib/browserLog.ts — the browser log the ServiceDesk4u extension attaches to a
// bug or a customer's ticket, read back for the request inspector.
//
// The extension writes it as browser-log.txt (chrome-extension/src/report/logText.ts);
// a session-replay.zip also carries the same log as page-log.json. Both end up
// as a BrowserLog. Also here: copying a request as cURL or fetch, and a HAR file
// that Chrome DevTools, Postman or Charles can open.

export interface LogRequest {
  t: number // when the answer came (or the request failed), ms since 1970
  method: string
  url: string // the query string is not recorded; "?…" marks that there was one
  status: number // 0: no answer (network error, blocked, cancelled)
  ms: number
  error?: string
  request?: string // what the page sent, with secret-looking values hidden
  requestCut?: boolean
  response?: string // what the server answered, likewise
  responseCut?: boolean
}

export interface LogConsole {
  t: number
  level: string // error, warn, exception, rejection
  message: string
}

export interface LogStep {
  t: number
  text: string
}

export interface BrowserLog {
  page: string
  title: string
  captured: number | null
  browser: string
  console: LogConsole[]
  network: LogRequest[]
  steps: LogStep[]
}

export const BROWSER_LOG_FILE = /^browser-log.*\.txt$/i
export const isBrowserLogFile = (name: string | null | undefined) => BROWSER_LOG_FILE.test(name ?? "")

export const isFailed = (r: LogRequest) => r.status === 0 || r.status >= 400
export const SLOW_MS = 1000
export const startOf = (r: LogRequest) => r.t - r.ms

// ── Reading browser-log.txt ──────────────────────────────────────────────────

const TIME = String.raw`\[(\d\d):(\d\d):(\d\d)\.(\d{3})\]`
const CONSOLE_LINE = new RegExp(`^${TIME} (ERROR|WARN|EXCEPTION|REJECTION) +(.*)$`)
const REQUEST_LINE = new RegExp(String.raw`^${TIME} (✗| ) (\S+) +(\d+|—) +(.+?)  \((\d+) ms\)(?:  (.*))?$`)
const BODY_LINE = /^ {13}(→|↳) (.*)$/
const STEP_LINE = new RegExp(`^${TIME} (.*)$`)
const CUT = " …(cut)"

/** null when the text isn't a ServiceDesk4u browser log. */
export function parseBrowserLog(text: string): BrowserLog | null {
  const lines = text.replace(/\r\n?/g, "\n").split("\n")
  if (lines[0]?.trim() !== "ServiceDesk4u browser log") return null

  const header = (label: string) => {
    const line = lines.find((l) => l.startsWith(`${label}:`))
    return line ? line.slice(label.length + 1).trim() : ""
  }
  const capturedText = header("Captured")
  const captured = capturedText && !Number.isNaN(Date.parse(capturedText)) ? Date.parse(capturedText) : null

  // The log has times of day only (UTC); the date is the capture's. A time
  // later than the capture was the day before (a log running past midnight).
  const day = captured != null ? Math.floor(captured / 86_400_000) * 86_400_000 : 0
  const at = (h: string, m: string, s: string, ms: string) => {
    const t = day + ((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number(ms)
    return captured != null && t > captured + 60_000 ? t - 86_400_000 : t
  }

  const log: BrowserLog = { page: header("Page"), title: header("Title"), captured, browser: header("Browser"), console: [], network: [], steps: [] }
  let section: "console" | "network" | "steps" | null = null
  // Where a line that starts nothing new belongs: a message or body that ran
  // over more than one line.
  let more: ((line: string) => void) | null = null

  for (const line of lines) {
    if (line.startsWith("== ")) {
      section = /^== Console/.test(line) ? "console" : /^== Requests/.test(line) ? "network" : /^== What the tester did/.test(line) ? "steps" : null
      more = null
      continue
    }
    if (!section || line === "(none)") continue

    if (section === "console") {
      const m = CONSOLE_LINE.exec(line)
      if (m) {
        const entry: LogConsole = { t: at(m[1]!, m[2]!, m[3]!, m[4]!), level: m[5]!.toLowerCase(), message: m[6]! }
        log.console.push(entry)
        more = (l) => (entry.message += `\n${l}`)
      } else more?.(line)
      continue
    }

    if (section === "network") {
      const m = REQUEST_LINE.exec(line)
      if (m) {
        const entry: LogRequest = {
          t: at(m[1]!, m[2]!, m[3]!, m[4]!),
          method: m[6]!,
          status: m[7] === "—" ? 0 : Number(m[7]),
          url: m[8]!,
          ms: Number(m[9]),
          ...(m[10] ? { error: m[10] } : {}),
        }
        log.network.push(entry)
        more = null
        continue
      }
      const body = BODY_LINE.exec(line)
      const last = log.network[log.network.length - 1]
      if (body && last) {
        const key = body[1] === "→" ? "request" : "response"
        last[key] = body[2]!
        more = (l) => (last[key] += `\n${l}`)
      } else more?.(line)
      continue
    }

    const m = STEP_LINE.exec(line)
    if (m) {
      const entry: LogStep = { t: at(m[1]!, m[2]!, m[3]!, m[4]!), text: m[5]! }
      log.steps.push(entry)
      more = (l) => (entry.text += `\n${l}`)
    } else more?.(line)
  }

  // A blank line ends each section; it isn't part of the last entry.
  for (const e of log.console) e.message = e.message.trimEnd()
  for (const e of log.steps) e.text = e.text.trimEnd()
  for (const r of log.network) {
    for (const [key, cut] of [["request", "requestCut"], ["response", "responseCut"]] as const) {
      let body = r[key]?.trimEnd()
      if (body == null) continue
      if (body.endsWith(CUT)) {
        body = body.slice(0, -CUT.length)
        r[cut] = true
      }
      r[key] = body
    }
  }
  return log
}

/** page-log.json from a session-replay.zip: the extension's own shape. */
export function fromPageLog(
  raw: { console?: LogConsole[]; network?: LogRequest[]; steps?: LogStep[] },
  about: Partial<Pick<BrowserLog, "page" | "title" | "captured" | "browser">> = {}
): BrowserLog {
  return {
    page: about.page ?? "",
    title: about.title ?? "",
    captured: about.captured ?? null,
    browser: about.browser ?? "",
    console: raw.console ?? [],
    network: (raw.network ?? []).map((n) => ({ ...n, ms: n.ms ?? 0 })),
    steps: raw.steps ?? [],
  }
}

// ── Making sense of it ───────────────────────────────────────────────────────

/** Console errors that came up to 3 seconds after a request ended: likely its doing. */
export function errorsAfter(log: BrowserLog, r: LogRequest, within = 3000): LogConsole[] {
  return log.console.filter((c) => c.level !== "warn" && c.t >= r.t - 50 && c.t <= r.t + within)
}

/** The failed request that most likely led to this console error, if any. */
export function likelyCause(log: BrowserLog, c: LogConsole, within = 3000): LogRequest | undefined {
  let best: LogRequest | undefined
  for (const r of log.network) if (isFailed(r) && r.t <= c.t + 50 && c.t - r.t <= within && (!best || r.t > best.t)) best = r
  return best
}

export function splitUrl(url: string): { origin: string; path: string; hadQuery: boolean } {
  const hadQuery = url.includes("?")
  const clean = url.replace(/\?.*$/, "")
  const m = /^(https?:\/\/[^/]+)(.*)$/i.exec(clean)
  return m ? { origin: m[1]!, path: m[2] || "/", hadQuery } : { origin: "", path: clean, hadQuery }
}

/** GraphQL's operationName, when the request has one: tells a row of POST /graphql apart. */
export function operationName(r: LogRequest): string | null {
  if (!r.request || !/graphql/i.test(r.url)) return null
  const m = /"operationName"\s*:\s*"([^"]+)"/.exec(r.request)
  return m ? m[1]! : null
}

export type BodyShape =
  | { kind: "json"; value: unknown; repaired?: boolean } // repaired: it was cut short and its end was closed off
  | { kind: "loose-json"; text: string }
  | { kind: "form"; fields: [string, string][] }
  | { kind: "text"; text: string }

/** How best to show a body: a JSON tree, form fields, JSON that was cut (laid out anyway), or text. */
export function bodyShape(text: string): BodyShape {
  const trimmed = text.trim()
  if (/^[[{]/.test(trimmed)) {
    try {
      return { kind: "json", value: JSON.parse(trimmed) }
    } catch {
      const repaired = repairJson(trimmed)
      return repaired !== undefined ? { kind: "json", value: repaired, repaired: true } : { kind: "loose-json", text: layOutJson(trimmed) }
    }
  }
  if (/^[^=&\s<{[]+=[^\s]*$/.test(trimmed)) {
    return { kind: "form", fields: [...new URLSearchParams(trimmed).entries()] }
  }
  return { kind: "text", text }
}

/** Indents JSON that doesn't parse (it was cut short), minding strings. */
export function layOutJson(text: string): string {
  let out = ""
  let depth = 0
  let inString = false
  let escaped = false
  const newline = () => `\n${"  ".repeat(Math.max(0, depth))}`
  for (const ch of text) {
    if (inString) {
      out += ch
      if (escaped) escaped = false
      else if (ch === "\\") escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      out += ch
    } else if (ch === "{" || ch === "[") {
      depth++
      out += ch + newline()
    } else if (ch === "}" || ch === "]") {
      depth--
      out += newline() + ch
    } else if (ch === ",") out += ch + newline()
    else if (ch === ":") out += ": "
    else if (!/\s/.test(ch)) out += ch
  }
  return out
}

// The extension keeps the first few thousand characters of a body, so a long
// one ends mid-way. Close it off at the last whole value so it parses: the
// fields before the cut are all there and usable.
function closeOff(text: string): string {
  const stack: string[] = []
  let inString = false
  let escaped = false
  for (const ch of text) {
    if (inString) {
      if (escaped) escaped = false
      else if (ch === "\\") escaped = true
      else if (ch === '"') inString = false
    } else if (ch === '"') inString = true
    else if (ch === "{") stack.push("}")
    else if (ch === "[") stack.push("]")
    else if (ch === "}" || ch === "]") stack.pop()
  }
  let out = inString ? `${escaped ? text.slice(0, -1) : text}"` : text
  out = out.replace(/[\s,]+$/, "")
  return out + stack.reverse().join("")
}

export function repairJson(text: string): unknown {
  const attempt = (candidate: string) => {
    try {
      return { ok: true as const, value: JSON.parse(candidate) as unknown }
    } catch {
      return { ok: false as const }
    }
  }
  for (const candidate of [closeOff(text), closeOff(`${text}":null`), closeOff(`${text}:null`), closeOff(`${text}null`)]) {
    const r = attempt(candidate)
    if (r.ok) return r.value
  }
  // Drop the half-written value: back to each comma outside a string, from the end.
  const commas: number[] = []
  let inString = false
  let escaped = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === "\\") escaped = true
      else if (ch === '"') inString = false
    } else if (ch === '"') inString = true
    else if (ch === ",") commas.push(i)
  }
  for (const i of commas.reverse().slice(0, 40)) {
    const r = attempt(closeOff(text.slice(0, i)))
    if (r.ok) return r.value
  }
  return undefined
}

// ── Using a body in code ─────────────────────────────────────────────────────

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/
const key = (k: string) => (IDENTIFIER.test(k) ? k : JSON.stringify(k))

function typeOf(value: unknown, indent: string): string {
  if (value === null) return "null"
  if (Array.isArray(value)) {
    if (!value.length) return "unknown[]"
    // Objects in a list are merged: a key some of them lack is optional.
    if (value.every((v) => v && typeof v === "object" && !Array.isArray(v))) {
      const rows = value as Record<string, unknown>[]
      const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))]
      const merged: Record<string, unknown> = {}
      const optional = new Set<string>()
      for (const k of keys) {
        const holder = rows.find((r) => k in r && r[k] !== null) ?? rows.find((r) => k in r)
        merged[k] = holder?.[k]
        if (rows.some((r) => !(k in r))) optional.add(k)
      }
      return `${objectType(merged, indent, optional)}[]`
    }
    const kinds = [...new Set(value.map((v) => typeOf(v, indent)))]
    return kinds.length === 1 ? `${kinds[0]}[]` : `(${kinds.join(" | ")})[]`
  }
  if (typeof value === "object") return objectType(value as Record<string, unknown>, indent)
  return typeof value === "number" ? "number" : typeof value === "boolean" ? "boolean" : "string"
}

function objectType(value: Record<string, unknown>, indent: string, optional = new Set<string>()): string {
  const entries = Object.entries(value)
  if (!entries.length) return "Record<string, unknown>"
  const inner = `${indent}  `
  return `{\n${entries.map(([k, v]) => `${inner}${key(k)}${optional.has(k) ? "?" : ""}: ${typeOf(v, inner)}`).join("\n")}\n${indent}}`
}

/** A TypeScript type for a body, to paste next to the code that sends or reads it. */
export function asTypeScript(value: unknown, name: string): string {
  return value && typeof value === "object" && !Array.isArray(value) ? `interface ${name} ${typeOf(value, "")}` : `type ${name} = ${typeOf(value, "")}`
}

/** The address as a pattern that matches on any host, for mocks. */
const routeOf = (r: LogRequest) => `**${splitUrl(r.url).path}`

function mockBody(r: LogRequest): { body: string; isJson: boolean } {
  if (!r.response) return { body: '""', isJson: false }
  const shape = bodyShape(r.response)
  return shape.kind === "json" ? { body: JSON.stringify(shape.value, null, 2), isJson: true } : { body: JSON.stringify(r.response), isJson: false }
}

const indentBy = (text: string, by: string) => text.replace(/\n/g, `\n${by}`)

/** Make a test or a local build get the same answer, to reproduce the bug on demand. */
export function asMock(r: LogRequest, tool: "cypress" | "playwright" | "msw"): string {
  const { body, isJson } = mockBody(r)
  const status = r.status || 500
  const note = r.responseCut ? "// The recorded answer was cut short; the end was closed off so it parses.\n" : ""
  if (tool === "cypress")
    return `${note}cy.intercept(${JSON.stringify(r.method)}, ${JSON.stringify(routeOf(r))}, {\n  statusCode: ${status},\n  body: ${indentBy(body, "  ")},\n}).as(${JSON.stringify(operationName(r) ?? "recorded")})`
  if (tool === "playwright")
    return `${note}await page.route(${JSON.stringify(routeOf(r))}, (route) =>\n  route.request().method() === ${JSON.stringify(r.method)}\n    ? route.fulfill({\n        status: ${status},\n        ${isJson ? `json: ${indentBy(body, "        ")}` : `body: ${body}`},\n      })\n    : route.fallback()\n)`
  const path = splitUrl(r.url).path
  return `${note}import { http, HttpResponse } from "msw"\n\nexport const recorded = http.${r.method.toLowerCase()}(${JSON.stringify(`*${path}`)}, () =>\n  HttpResponse.${isJson ? "json" : "text"}(${indentBy(body, "  ")}, { status: ${status} })\n)`
}

// ── For the AI's "Explain this failure" ──────────────────────────────────────

const shortRequest = (r: LogRequest) =>
  `${r.method} ${splitUrl(r.url).path} → ${r.status || "no answer"} (${r.ms} ms)${r.error ? ` ${r.error}` : ""}${r.response && isFailed(r) ? ` ↳ ${r.response.slice(0, 120)}` : ""}`

/** What the AI gets besides the request itself: the errors after it, the requests around it, the steps before it. */
export function explainContext(log: BrowserLog, r: LogRequest) {
  const near = log.network
    .filter((o) => o !== r && Math.abs(o.t - r.t) <= 60_000)
    .sort((a, b) => Math.abs(a.t - r.t) - Math.abs(b.t - r.t))
    .slice(0, 20)
    .sort((a, b) => a.t - b.t)
  return {
    // The errors just after it (likely its doing) first, then any in the 10 seconds before.
    consoleErrors: [
      ...errorsAfter(log, r).map((c) => `after: ${c.level}: ${c.message}`),
      ...log.console.filter((c) => c.level !== "warn" && c.t < r.t - 50 && c.t >= startOf(r) - 10_000).map((c) => `before: ${c.level}: ${c.message}`),
    ]
      .slice(0, 8)
      .map((s) => s.slice(0, 1500)),
    otherRequests: near.map((o) => `${o.t < r.t ? "before" : "after"}: ${shortRequest(o)}`.slice(0, 300)),
    steps: log.steps.filter((s) => s.t <= r.t + 2000).slice(-20).map((s) => s.text.slice(0, 300)),
  }
}

// ── Console errors: stack frames, grouping, "Explain" and the agent prompt ───
// The AI error detective (FR-20261208-409). The extension keeps up to 8 stack
// frames under an error's message (content/pageHook.ts); older logs have the
// first frame on the message's own line.

export interface StackFrame {
  fn?: string
  file: string // the address without host or query: /src/components/UserList.tsx
  line: number
  col?: number
}

// "at fn (https://app/src/a.tsx?t=1:12:5)", "at https://app/a.js:3:9", "at async fn (…)"
const V8_FRAME = /\bat (?:(.+?) \()?([^\s()]+?):(\d+)(?::(\d+))?\)?(?=\s|$)/g
// "fn@https://app/a.js:3:9" (Firefox, Safari)
const FIREFOX_FRAME = /^\s*([^@\s]*)@(\S+?):(\d+)(?::(\d+))?\s*$/
// An uncaught error's location the extension adds: "… (https://app/a.js:3:9)"
const WHERE = /\(([^\s()]+?):(\d+):(\d+)\)\s*$/

const fileOf = (address: string) => address.replace(/^[a-z][\w+.-]*:\/\/[^/]*/i, "").replace(/[?#].*$/, "") || address

function frameOf(fn: string | undefined, address: string, line: string, col: string | undefined): StackFrame {
  return { ...(fn?.trim() ? { fn: fn.trim() } : {}), file: fileOf(address), line: Number(line), ...(col ? { col: Number(col) } : {}) }
}

/** The stack frames in a console message, top first. Empty when it has none. */
export function stackFrames(message: string): StackFrame[] {
  const frames: StackFrame[] = []
  for (const line of message.split("\n")) {
    for (const m of line.matchAll(V8_FRAME)) frames.push(frameOf(m[1], m[2]!, m[3]!, m[4]))
    const ff = FIREFOX_FRAME.exec(line)
    if (ff && !line.trimStart().startsWith("at ")) frames.push(frameOf(ff[1], ff[2]!, ff[3]!, ff[4]))
  }
  if (!frames.length) {
    const m = WHERE.exec(message.split("\n")[0] ?? "")
    if (m) frames.push(frameOf(undefined, m[1]!, m[2]!, m[3]))
  }
  return frames
}

/** The first line of a message without a stack frame or location stuck to its end. */
export function headline(message: string): string {
  return (message.split("\n")[0] ?? "")
    .replace(/\s+at\s+(?:.+? \()?[^\s()]+:\d+(?::\d+)?\)?\s*$/, "")
    .replace(WHERE, "")
    .trim()
}

/**
 * What makes two console messages "the same error": the level, the first line
 * with ids and numbers taken out, and the top stack frame.
 */
export function errorSignature(c: LogConsole): string {
  const text = headline(c.message)
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<id>")
    .replace(/\b(?=[0-9a-f]*\d)[0-9a-f]{8,}\b/gi, "<id>")
    .replace(/\d+(?:\.\d+)?/g, "#")
    .replace(/\s+/g, " ")
  const top = stackFrames(c.message)[0]
  return `${c.level}|${text}|${top ? `${top.file}:${top.line}` : ""}`
}

export interface ConsoleGroup {
  key: string
  level: string
  first: LogConsole
  last: LogConsole
  entries: LogConsole[]
  count: number
  frames: StackFrame[] // the first occurrence's
}

/** Console messages with similar ones together, in the order each first came up. */
export function groupConsole(messages: LogConsole[]): ConsoleGroup[] {
  const groups = new Map<string, ConsoleGroup>()
  for (const c of messages) {
    const key = errorSignature(c)
    const group = groups.get(key)
    if (group) {
      group.entries.push(c)
      group.count++
      if (c.t >= group.last.t) group.last = c
      if (c.t < group.first.t) group.first = c
    } else groups.set(key, { key, level: c.level, first: c, last: c, entries: [c], count: 1, frames: stackFrames(c.message) })
  }
  return [...groups.values()].sort((a, b) => a.first.t - b.first.t)
}

/** What the AI gets to explain a console error: the error (its first occurrence) and what came just before it. */
export function errorExplainContext(log: BrowserLog, g: ConsoleGroup) {
  const c = g.first
  const cause = c.level === "warn" ? undefined : likelyCause(log, c)
  return {
    error: {
      level: g.level as "error" | "warn" | "exception" | "rejection",
      message: c.message.trim().slice(0, 4000) || "(an empty message)",
      count: g.count,
      ...(c.message.length > 4000 || c.message.endsWith("…") ? { cut: true } : {}),
    },
    ...(cause ? { likelyRequest: shortRequest(cause).slice(0, 600) } : {}),
    otherErrors: log.console
      .filter((o) => o.level !== "warn" && o.t < c.t && o.t >= c.t - 10_000 && errorSignature(o) !== g.key)
      .slice(-8)
      .map((o) => `before: ${o.level}: ${o.message}`.slice(0, 1500)),
    otherRequests: log.network
      .filter((r) => r !== cause && r.t <= c.t + 2000 && r.t >= c.t - 10_000)
      .slice(-20)
      .map((r) => `${r.t <= c.t ? "before" : "after"}: ${shortRequest(r)}`.slice(0, 300)),
    steps: log.steps.filter((s) => s.t <= c.t + 500).slice(-20).map((s) => s.text.slice(0, 300)),
  }
}

/** The AI's reading of an error, as both inspectors have it. */
export interface ErrorAnalysis {
  summary: string
  likelyCause: string
  whereToLook: string[]
  suggestedFix: string
  confidence?: string
}

const LEVEL_NAME: Record<string, string> = {
  error: "console.error",
  warn: "console.warn",
  exception: "Uncaught exception",
  rejection: "Unhandled promise rejection",
}

/**
 * A bug-fix prompt for a coding agent (Claude Code, Cursor, Copilot…): the
 * error, its stack, what happened just before and, if there is one, the AI's
 * explanation as a lead to check. Worded like the VS Code extension's Bug Fix
 * template (vscode-extension/src/prompts/templates/bugFix.ts).
 */
export function errorAgentPrompt(log: BrowserLog, g: ConsoleGroup, analysis?: ErrorAnalysis | null): string {
  const c = g.first
  const title = headline(c.message) || c.message.split("\n")[0] || "Console error"
  const ownFrame = g.frames.find((f) => !/node_modules|\/deps\/|vendor|chunk-|webpack\/bootstrap/i.test(f.file))
  const context = errorExplainContext(log, g)
  const list = (items: string[]) => items.map((i) => `- ${i}`).join("\n")
  const fence = (text: string) => `\`\`\`text\n${text.replace(/```/g, "ˋˋˋ")}\n\`\`\``

  const lines = [
    `# Fix bug: ${title.slice(0, 160)}`,
    "## Objective",
    `Find the root cause of this JavaScript error and fix it properly in the code, so it can't come back. Prove the fix with a test that fails before the change and passes after it.${ownFrame ? ` Start in \`${ownFrame.file}:${ownFrame.line}\`.` : ""}`,
    "## Context",
    "### The error",
    list(
      [
        `Kind: ${LEVEL_NAME[c.level] ?? c.level}`,
        `Happened: ${g.count === 1 ? "once" : `${g.count} times`}`,
        log.page ? `Page: ${log.page}` : "",
        log.browser ? `Browser: ${log.browser}` : "",
      ].filter(Boolean)
    ),
    fence(c.message),
    g.frames.length
      ? `### Stack frames (top first)\n${g.frames
          .slice(0, 10)
          .map((f, i) => `${i + 1}. ${f.fn ? `\`${f.fn}\` in ` : ""}\`${f.file}:${f.line}${f.col ? `:${f.col}` : ""}\``)
          .join("\n")}`
      : "### Stack frames\nThe browser gave no stack frames for this error.",
    context.likelyRequest ? `### The request that most likely caused it\n${context.likelyRequest}` : "",
    context.steps.length ? `### What the tester did\n${context.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}` : "",
    context.otherErrors.length ? `### Other errors just before\n${list(context.otherErrors.map((e) => e.replace(/^before: /, "")))}` : "",
    context.otherRequests.length ? `### Requests around it\n${list(context.otherRequests)}` : "",
    analysis
      ? [
          "### AI explanation (from the browser log only, not the code: verify it)",
          `- Problem: ${analysis.summary}`,
          analysis.likelyCause ? `- Likely cause: ${analysis.likelyCause}` : "",
          analysis.whereToLook.length ? `- Where to investigate:\n${analysis.whereToLook.map((w) => `  - ${w}`).join("\n")}` : "",
          analysis.suggestedFix ? `- Suggested fix: ${analysis.suggestedFix}` : "",
          analysis.confidence ? `- Confidence: ${analysis.confidence}` : "",
        ]
          .filter(Boolean)
          .join("\n")
      : "",
    "## Instructions",
    [
      "1. Before changing anything, understand the code where the error is thrown: start from the topmost stack frame in the app's own code and trace where the failing value comes from (an API answer, props, state).",
      "2. Reproduce the error first: with a failing test if the project has a test setup, otherwise by describing the exact steps and what you observe.",
      "3. Find the root cause and say what it is and where. Treat the AI explanation as a lead, not a fact. Don't patch the symptom: no swallowing the error, no optional chaining that only hides it, no special-casing the input that triggered it.",
      "4. Check where else the same mistake could occur, and consider edge cases: loading, empty, null and error answers, repeated and concurrent input.",
      "5. Implement the smallest change that removes the root cause.",
      "6. Add a regression test that fails without the fix and passes with it.",
      "7. Run the project's tests, type-check and lint, and report the results.",
      "",
      "If you can't reproduce the error, say so plainly and list what you tried, rather than guessing at a fix.",
    ].join("\n"),
    "## Constraints",
    list([
      "Follow the project's existing conventions and patterns.",
      "Keep the change minimal: no unrelated refactors.",
      "Don't weaken, skip or delete an existing test to make it pass.",
      "Values shown as [hidden] were removed from the log for privacy: don't try to recover them.",
    ]),
    "## Deliverables",
    list([
      "The root cause, in a few sentences, with the file and line.",
      "The files you changed and why.",
      "The regression test and the test results.",
      "Any assumptions, and other problems you noticed but didn't change.",
    ]),
  ]
  return lines.filter(Boolean).join("\n\n")
}

// ── Copy as… ─────────────────────────────────────────────────────────────────

function contentType(body: string): string {
  const shape = bodyShape(body)
  return shape.kind === "json" || shape.kind === "loose-json" ? "application/json" : shape.kind === "form" ? "application/x-www-form-urlencoded" : "text/plain"
}

const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

/** What's missing from a copy, as comment lines: the log never keeps headers or the query string. */
function gaps(r: LogRequest, comment: string): string[] {
  const notes = ["Headers and cookies aren't recorded: add your own sign-in token below."]
  if (splitUrl(r.url).hadQuery) notes.push("The address had a query string, which isn't recorded: add it back.")
  if (r.requestCut) notes.push("The body was cut short by the extension: complete it before sending.")
  if (r.request?.includes("[hidden")) notes.push("Values shown as [hidden] were hidden by the extension: fill them in.")
  return notes.map((n) => `${comment} ${n}`)
}

export function asCurl(r: LogRequest): string {
  const url = r.url.replace(/\?.*$/, "")
  const parts = [`curl -X ${r.method} ${shellQuote(url)}`, `  -H ${shellQuote("Authorization: Bearer <your token>")}`]
  if (r.request) {
    parts.push(`  -H ${shellQuote(`Content-Type: ${contentType(r.request)}`)}`)
    parts.push(`  --data-raw ${shellQuote(r.request)}`)
  }
  return [...gaps(r, "#"), parts.join(" \\\n")].join("\n")
}

export function asFetch(r: LogRequest): string {
  const url = r.url.replace(/\?.*$/, "")
  const headers: Record<string, string> = { Authorization: "Bearer <your token>" }
  if (r.request) headers["Content-Type"] = contentType(r.request)
  const options = [`  method: ${JSON.stringify(r.method)},`, `  headers: ${JSON.stringify(headers)},`, `  credentials: "include",`]
  if (r.request) options.push(`  body: ${JSON.stringify(r.request)},`)
  return [...gaps(r, "//"), `const res = await fetch(${JSON.stringify(url)}, {`, ...options, `})`, `console.log(res.status, await res.text())`].join("\n")
}

// ── HAR ──────────────────────────────────────────────────────────────────────

/** A HAR 1.2 file of the requests, for Chrome DevTools (Network → Import), Postman or Charles. */
export function asHar(log: BrowserLog): string {
  const pageStart = log.network.length ? Math.min(...log.network.map(startOf)) : (log.captured ?? Date.now())
  const entries = log.network.map((r) => {
    const request: Record<string, unknown> = {
      method: r.method,
      url: r.url.replace(/\?.*$/, ""),
      httpVersion: "HTTP/1.1",
      headers: [],
      queryString: [],
      cookies: [],
      headersSize: -1,
      bodySize: r.request ? r.request.length : 0,
    }
    if (r.request) request.postData = { mimeType: contentType(r.request), text: r.request }
    const response = r.response ?? ""
    return {
      pageref: "page_1",
      startedDateTime: new Date(startOf(r)).toISOString(),
      time: r.ms,
      request,
      response: {
        status: r.status,
        statusText: r.error ?? "",
        httpVersion: "HTTP/1.1",
        headers: [],
        cookies: [],
        content: { size: response.length, mimeType: response ? contentType(response) : "x-unknown", text: response },
        redirectURL: "",
        headersSize: -1,
        bodySize: -1,
        ...(r.error ? { _error: r.error } : {}),
      },
      cache: {},
      timings: { send: 0, wait: r.ms, receive: 0 },
    }
  })
  return JSON.stringify(
    {
      log: {
        version: "1.2",
        creator: { name: "ServiceDesk4u browser extension", version: "1" },
        comment: "Recorded by the ServiceDesk4u extension. Headers, cookies and query strings aren't recorded, bodies are short copies with secret-looking values hidden.",
        pages: [{ id: "page_1", title: log.title || log.page, startedDateTime: new Date(pageStart).toISOString(), pageTimings: {} }],
        entries,
      },
    },
    null,
    2
  )
}
