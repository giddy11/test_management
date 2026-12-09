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
  trace?: ClickTrace // a click: the handler and components behind the element (FR-20261208-424)
  effects?: StepEffects // a click: what it did in the page (FR-20261208-417)
}

// ── What a click did (FR-20261208-417) ───────────────────────────────────────

/** How long after a click the extension looks for what it did. */
export const EFFECT_WINDOW_MS = 1500

/**
 * What the extension saw in the page after a click (content/clickEffects.ts).
 * Requests and console errors aren't in here: they are in the log already,
 * matched to the click by time (clickOutcome).
 */
export interface StepEffects {
  ms: number // how long it watched: shorter when the page unloaded first
  // What took the click: a React or Vue handler, a listener on the element or a
  // parent (dom), only one on the page as a whole (page: it may have, it can't
  // tell), the browser's own action (native: a link, a form's submit button),
  // or nothing. Absent when it can't tell (recording was turned on after the
  // page loaded, so listeners added before then weren't seen).
  listener?: { by: "react" | "vue" | "dom" | "page" | "native" | "none"; name?: string }
  // Changes in the page, net: leaving out nodes that were already changing
  // before the click (a clock, an animation) and ones that came and went (ripples).
  dom: { added: number; removed: number; changed: number }
  opened?: string // a dialog, alert, menu… that appeared
  route?: string // the path it went to, when the address changed
  storage?: number // writes to localStorage / sessionStorage
  renders?: number // React commits / Vue component updates (only when their devtools are installed)
  disabled?: boolean // the element was disabled: the browser didn't pass the click on
  left?: boolean // the page unloaded (a full page load) before the watch ended
}

// browser-log.txt: under a click step, the verdict then the effects:
//   "             ⇒ no effect · listener react:handleSave · dom +0 -0 ~0 · renders 1 · watched 1500ms"
const EFFECT_LINE = /^ {13}⇒ (.*)$/
const LISTENERS = new Set(["react", "vue", "dom", "page", "native", "none"])
const word = (s: string) => s.replace(/\s+/g, "_").replace(/·/g, "-").slice(0, 120)

/** A click's effects as their line in browser-log.txt (without the indent and arrow). */
export function effectsText(e: StepEffects, verdict?: string): string {
  const parts: string[] = verdict ? [verdict] : []
  if (e.disabled) parts.push("disabled")
  if (e.listener) parts.push(`listener ${e.listener.by}${e.listener.name ? `:${word(e.listener.name)}` : ""}`)
  parts.push(`dom +${e.dom.added} -${e.dom.removed} ~${e.dom.changed}`)
  if (e.opened) parts.push(`opened ${word(e.opened)}`)
  if (e.route) parts.push(`route ${word(e.route)}`)
  if (e.storage) parts.push(`storage ${e.storage}`)
  if (e.renders) parts.push(`renders ${e.renders}`)
  if (e.left) parts.push("left")
  parts.push(`watched ${e.ms}ms`)
  return parts.join(" · ")
}

/** The effects in a browser-log.txt line, or null when it isn't one. */
export function parseEffectsText(text: string): StepEffects | null {
  const e: StepEffects = { ms: EFFECT_WINDOW_MS, dom: { added: 0, removed: 0, changed: 0 } }
  let seen = false
  for (const part of text.split(" · ")) {
    const space = part.indexOf(" ")
    const key = space < 0 ? part : part.slice(0, space)
    const value = space < 0 ? "" : part.slice(space + 1)
    if (part === "disabled") e.disabled = true
    else if (part === "left") e.left = true
    else if (key === "listener") {
      const [by = "", ...name] = value.split(":")
      if (LISTENERS.has(by)) e.listener = { by: by as NonNullable<StepEffects["listener"]>["by"], ...(name.length ? { name: name.join(":") } : {}) }
    } else if (key === "dom") {
      const m = /^\+(\d+) -(\d+) ~(\d+)$/.exec(value)
      if (!m) continue
      e.dom = { added: Number(m[1]), removed: Number(m[2]), changed: Number(m[3]) }
      seen = true
    } else if (key === "opened") e.opened = value
    else if (key === "route") e.route = value
    else if (key === "storage") e.storage = Number(value) || 0
    else if (key === "renders") e.renders = Number(value) || 0
    else if (key === "watched") e.ms = Number(value.replace(/ms$/, "")) || EFFECT_WINDOW_MS
  }
  return seen ? e : null
}

export const isClickStep = (s: LogStep) => s.text.startsWith("Click ")

export type ClickVerdict = "no-effect" | "failed" | "error" | "worked"

export interface ClickFact {
  text: string
  tone: "good" | "bad" | "plain"
  request?: LogRequest // "Sent …": the request, to open it
}

/** What a click did, from what the extension saw and what the log holds around it. */
export interface ClickOutcome {
  verdict: ClickVerdict | null // null: an older log with nothing to go by
  requests: LogRequest[] // started within 1.5 s of the click, background polls left out
  failed: LogRequest[]
  errors: LogConsole[]
  navigated?: string // the path of a page load or route change right after it
  // The answers, in order: was it clicked, did a listener run, was a request
  // sent (did it fail), did the app's state change, did the page change.
  facts: ClickFact[]
}

const requestKey = (r: LogRequest) => `${r.method} ${splitUrl(r.url).path}`

// A GET the page also makes when nobody clicks (a poll, a heartbeat): not the click's doing.
function isBackgroundPoll(log: BrowserLog, r: LogRequest): boolean {
  if (r.method !== "GET" && r.method !== "HEAD") return false
  const same = log.network.filter((o) => requestKey(o) === requestKey(r))
  if (same.length < 3) return false
  const clicks = log.steps.filter(isClickStep)
  const unprompted = same.filter((o) => !clicks.some((s) => startOf(o) >= s.t - 50 && startOf(o) <= s.t + EFFECT_WINDOW_MS))
  return unprompted.length >= 2
}

const LISTENER_FACT: Record<NonNullable<StepEffects["listener"]>["by"], (name?: string) => ClickFact> = {
  react: (n) => ({ text: `React handler ${n || "(anonymous)"} ran`, tone: "good" }),
  vue: (n) => ({ text: `Vue handler ${n || "(anonymous)"} ran`, tone: "good" }),
  dom: (n) => ({ text: `A click listener ran${n && n !== "(anonymous)" ? ` (${n})` : ""}`, tone: "good" }),
  page: () => ({ text: "No listener on the element; one on the page as a whole may have taken it", tone: "plain" }),
  native: (n) => ({ text: `No script listener: the browser's own action${n ? ` (${n})` : ""}`, tone: "plain" }),
  none: () => ({ text: "No click listener on the element or its parents", tone: "bad" }),
}

const times = (n: number) => (n === 1 ? "once" : `${n} times`)

/** What a click step did: the verdict for its badge, and the answers to show when it's opened. */
export function clickOutcome(log: BrowserLog, s: LogStep): ClickOutcome {
  const e = s.effects
  const requests = requestsAfterStep(log, s, EFFECT_WINDOW_MS)
  const failed = requests.filter(isFailed)
  const errors = log.console.filter((c) => c.level !== "warn" && c.t >= s.t - 50 && c.t <= s.t + EFFECT_WINDOW_MS)
  const next = log.steps.find((o) => o.t > s.t && o.t <= s.t + EFFECT_WINDOW_MS + 1000 && /^(Go to|Open) /.test(o.text))
  const navigated = e?.route ?? next?.text.replace(/^(Go to|Open) /, "")
  const facts: ClickFact[] = []

  if (e?.disabled) facts.push({ text: "The element was disabled: the browser didn't pass the click on", tone: "bad" })
  const handler = s.trace?.handler
  if (handler && s.trace) facts.push(LISTENER_FACT[s.trace.framework === "react" ? "react" : "vue"](`${handler.name} (${handler.event})`))
  else if (e?.listener) facts.push(LISTENER_FACT[e.listener.by](e.listener.name))

  for (const r of requests) facts.push({ text: `Sent ${r.method} ${splitUrl(r.url).path} → ${r.status || r.error || "no answer"}`, tone: isFailed(r) ? "bad" : "good", request: r })
  if (!requests.length && (e || navigated)) facts.push({ text: "No request was sent", tone: "plain" })

  if (navigated) facts.push({ text: `Went to ${navigated}`, tone: "good" })
  if (e?.storage) facts.push({ text: `Wrote to the browser's storage ${times(e.storage)}`, tone: "good" })
  if (e?.renders) facts.push({ text: `The app re-rendered ${times(e.renders)}`, tone: "good" })

  const domTotal = e ? e.dom.added + e.dom.removed + e.dom.changed : 0
  if (e?.opened) facts.push({ text: `Opened a ${e.opened}`, tone: "good" })
  if (e?.left) facts.push({ text: "The page unloaded: a new page started loading", tone: "good" })
  else if (e && domTotal) {
    const bits = [e.dom.added && `${e.dom.added} added`, e.dom.removed && `${e.dom.removed} removed`, e.dom.changed && `${e.dom.changed} updated`].filter(Boolean)
    facts.push({ text: `The page changed: ${bits.join(", ")}`, tone: "good" })
  } else if (e && !e.disabled) facts.push({ text: "Nothing on the page changed", tone: "bad" })
  for (const c of errors.slice(0, 2)) facts.push({ text: `Console ${c.level}: ${c.message.split("\n")[0]!.slice(0, 160)}`, tone: "bad" })

  const changed = Boolean(e && (domTotal || e.opened || e.route || e.left))
  let verdict: ClickVerdict | null = null
  if (e?.disabled) verdict = "no-effect"
  else if (failed.length) verdict = "failed"
  else if (errors.length) verdict = "error"
  else if (requests.length || navigated || changed) verdict = "worked"
  else if (e) verdict = "no-effect"
  return { verdict, requests, failed, errors, ...(navigated ? { navigated } : {}), facts }
}

/** The verdict in words, for browser-log.txt and prompts: "no effect", "failed 500", "error", "worked". */
export function outcomeWord(o: ClickOutcome): string {
  if (o.verdict === "no-effect") return "no effect"
  if (o.verdict === "failed") return `failed ${o.failed[0]!.status || "no answer"}`
  return o.verdict ?? ""
}

/** The badge for a click: "No effect", "Failed · 500", "Error" or what it did. */
export function outcomeBadge(o: ClickOutcome): string {
  if (o.verdict === "no-effect") return "No effect"
  if (o.verdict === "failed") return `Failed · ${o.failed[0]!.status || "no answer"}`
  if (o.verdict === "error") return "Error"
  if (o.verdict !== "worked") return ""
  const bits = [o.requests.length ? `${o.requests.length} request${o.requests.length === 1 ? "" : "s"}` : "", o.navigated ? "navigated" : "", o.facts.some((f) => /^The page changed|^Opened/.test(f.text)) ? "UI updated" : ""]
  return bits.filter(Boolean).join(" · ") || "Did something"
}

/**
 * What's behind a clicked element, read by the extension in the page from the
 * framework's own bookkeeping (React fibers, Vue component instances): the
 * event handler, where the element is written in the source, and the
 * components around it. Development builds name things; production builds
 * usually have short names and no file.
 */
export interface ClickTrace {
  framework: "react" | "vue" | "vue2"
  handler?: { event: string; name: string } // onClick, "handleSave" or "(anonymous)"
  // Where the clicked element is written: the JSX (React) or the component file (Vue).
  // bundled: still a script address and position, before the report page maps it.
  source?: { path: string; line?: number; column?: number; bundled?: boolean }
  components: { name: string; file?: string }[] // innermost first
}

// browser-log.txt: under a click step,
//   "             ↪ react · handler onClick=handleSave · source src/components/Toolbar.tsx:40:7 · components SaveButton < Toolbar < App"
const TRACE_LINE = /^ {13}↪ (.*)$/
const LOCATION = /^(\S+?)(?::(\d+))?(?::(\d+))?$/

/** A click trace as its line in browser-log.txt (without the indent and arrow). */
export function traceText(t: ClickTrace): string {
  const parts: string[] = [t.framework]
  if (t.handler) parts.push(`handler ${t.handler.event}=${t.handler.name.replace(/\s+/g, "_")}`)
  if (t.source) parts.push(`source ${t.source.path.replace(/\s/g, "_")}${t.source.line ? `:${t.source.line}${t.source.column ? `:${t.source.column}` : ""}` : ""}`)
  if (t.components.length) parts.push(`components ${t.components.map((c) => `${c.name.replace(/[\s<@]/g, "_")}${c.file ? `@${c.file.replace(/\s/g, "_")}` : ""}`).join(" < ")}`)
  return parts.join(" · ")
}

/** The trace in a browser-log.txt line, or null when it isn't one. */
export function parseTraceText(text: string): ClickTrace | null {
  const [framework, ...parts] = text.split(" · ")
  if (framework !== "react" && framework !== "vue" && framework !== "vue2") return null
  const trace: ClickTrace = { framework, components: [] }
  for (const part of parts) {
    const space = part.indexOf(" ")
    const key = part.slice(0, space)
    const value = part.slice(space + 1).trim()
    if (key === "handler") {
      const [event, name] = value.split("=")
      if (event && name) trace.handler = { event, name }
    } else if (key === "source") {
      const m = LOCATION.exec(value)
      if (m) trace.source = { path: m[1]!, ...(m[2] ? { line: Number(m[2]) } : {}), ...(m[3] ? { column: Number(m[3]) } : {}) }
    } else if (key === "components") {
      trace.components = value.split(" < ").map((c) => {
        const [name, file] = c.split("@")
        return { name: name!, ...(file ? { file } : {}) }
      })
    }
  }
  return trace
}

/** The requests a click started: those that began within 3 seconds after it, first ones first. */
export function requestsAfterStep(log: BrowserLog, s: LogStep, within = EFFECT_WINDOW_MS): LogRequest[] {
  return log.network
    .filter((r) => startOf(r) >= s.t - 50 && startOf(r) <= s.t + within && !isBackgroundPoll(log, r))
    .sort((a, b) => startOf(a) - startOf(b))
    .slice(0, 5)
}

/**
 * A step with what's behind it, for the AI and agent prompts: "Click the "Save"
 * button (onClick handleSave, in <Toolbar>, src/Toolbar.tsx:40) → no effect".
 */
export function stepText(s: LogStep, log?: BrowserLog): string {
  const outcome = log && isClickStep(s) && s.effects ? outcomeWord(clickOutcome(log, s)) : ""
  const text = traced(s)
  return outcome ? `${text} → ${outcome}` : text
}

function traced(s: LogStep): string {
  const t = s.trace
  if (!t) return s.text
  const bits = [
    t.handler ? `${t.handler.event} ${t.handler.name}` : "",
    t.components[0] ? `in <${t.components[0].name}>` : "",
    t.source && !t.source.bundled ? `${t.source.path}${t.source.line ? `:${t.source.line}` : ""}` : "",
  ].filter(Boolean)
  return bits.length ? `${s.text} (${bits.join(", ")})` : s.text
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

    const lastStep = log.steps[log.steps.length - 1]
    const effected = EFFECT_LINE.exec(line)
    if (effected && lastStep) {
      const effects = parseEffectsText(effected[1]!)
      if (effects) {
        lastStep.effects = effects
        more = null
        continue
      }
    }
    const traced = TRACE_LINE.exec(line)
    if (traced && lastStep) {
      const trace = parseTraceText(traced[1]!)
      if (trace) {
        lastStep.trace = trace
        more = null
        continue
      }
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
    steps: log.steps.filter((s) => s.t <= r.t + 2000).slice(-20).map((s) => stepText(s, log).slice(0, 400)),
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

/** Where a frame is in the original code, as the extension wrote it after the frame. */
export interface MappedLocation {
  path: string
  line: number
  column?: number
}

// The extension resolves frames through the site's source maps when the bug
// is reported and writes the original location after the frame:
//   "    at r (https://app/assets/index-3f2a.js:1:2034) [source: src/a.tsx:12:5]"
// Taken off before the frame is read, so grouping and frames don't change.
const MAPPED = /\s+\[source: ([^\]\s]+?):(\d+)(?::(\d+))?\]\s*$/
const mappedOf = (m: RegExpExecArray | null): MappedLocation | null =>
  m ? { path: m[1]!, line: Number(m[2]), ...(m[3] ? { column: Number(m[3]) } : {}) } : null

// Each frame with the script's whole address (host included, query and hash
// taken off), which the source map lookup needs, and its original location
// if the extension wrote one.
function framesWithAddress(message: string): { frame: StackFrame; address: string; mapped: MappedLocation | null }[] {
  const out: { frame: StackFrame; address: string; mapped: MappedLocation | null }[] = []
  let mapped: MappedLocation | null = null
  const add = (fn: string | undefined, address: string, line: string, col: string | undefined) =>
    out.push({ frame: frameOf(fn, address, line, col), address: address.replace(/[?#].*$/, ""), mapped })
  for (const raw of message.split("\n")) {
    const suffix = MAPPED.exec(raw)
    mapped = mappedOf(suffix)
    const line = suffix ? raw.slice(0, suffix.index) : raw
    for (const m of line.matchAll(V8_FRAME)) add(m[1], m[2]!, m[3]!, m[4])
    const ff = FIREFOX_FRAME.exec(line)
    if (ff && !line.trimStart().startsWith("at ")) add(ff[1], ff[2]!, ff[3]!, ff[4])
  }
  mapped = null
  if (!out.length) {
    const m = WHERE.exec(message.split("\n")[0] ?? "")
    if (m) add(undefined, m[1]!, m[2]!, m[3])
  }
  return out
}

/** The stack frames in a console message, top first. Empty when it has none. */
export function stackFrames(message: string): StackFrame[] {
  return framesWithAddress(message).map((f) => f.frame)
}

/** The original locations the extension wrote after the frames, in stackFrames' order (null: none). */
export function mappedFrames(message: string): (MappedLocation | null)[] {
  return framesWithAddress(message).map((f) => f.mapped)
}

/**
 * The message with each frame's original location written after it, for
 * browser-log.txt (mapped: in stackFrames' order; null leaves a frame as it is).
 * Only frames on their own lines are marked; a frame already marked is left.
 */
export function withMappedFrames(message: string, mapped: readonly (MappedLocation | null)[]): string {
  let i = 0
  return message
    .split("\n")
    .map((raw, n) => {
      const marked = MAPPED.test(raw)
      const line = raw.replace(MAPPED, "")
      // Counted as framesWithAddress counts them, so the indexes line up.
      const count = [...line.matchAll(V8_FRAME)].length + (FIREFOX_FRAME.test(line) && !line.trimStart().startsWith("at ") ? 1 : 0)
      const at = count ? mapped[i + count - 1] : null
      i += count
      // The first line is the message itself: a frame stuck to it stays as it is.
      if (n === 0 || marked || !at) return raw
      return `${raw} [source: ${at.path.replace(/[\s\]]/g, "_")}:${at.line}${at.column ? `:${at.column}` : ""}]`
    })
    .join("\n")
}

/**
 * The script addresses of the frames in stackFrames' order:
 * "https://app.test/assets/index-3f2a.js". A frame recorded without a host
 * gets the page's origin.
 */
export function frameAddresses(message: string, page?: string): string[] {
  let origin = ""
  try {
    origin = page ? new URL(page).origin : ""
  } catch {
    origin = ""
  }
  return framesWithAddress(message).map(({ address }) => (/^[a-z][\w+.-]*:\/\//i.test(address) || !origin ? address : `${origin}${address.startsWith("/") ? "" : "/"}${address}`))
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
    steps: log.steps.filter((s) => s.t <= c.t + 500).slice(-20).map((s) => stepText(s, log).slice(0, 400)),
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

// The bug-fix prompt for a console error (errorAgentPrompt) lives in ./agentPrompt with the other agent prompts.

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
