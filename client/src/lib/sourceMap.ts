// lib/sourceMap.ts — reading source maps (v3) to turn a minified stack frame
// ("/assets/index-3f2a.js:1:20340") into the original file and line
// ("src/components/UserList.tsx:12") (FR-20261208-424, code-to-browser
// traceability). No dependencies and no DOM or Node APIs beyond atob and
// TextDecoder, so the web app and the Chrome extension both bundle it.
//
// vscode-extension/src/trace/sourceMaps.ts is a copy (that package can't import
// from here), used when the site publishes no maps and the developer's local
// build has them: keep the two in step.
import { VSCODE_EXTENSION_ID } from "./agentPrompt"

export interface OriginalPosition {
  source: string // as the map names it: "webpack://app/./src/a.tsx", "../../src/a.tsx"
  path: string // cleaned up for finding it in a repository: "src/a.tsx"
  line: number // 1-based
  column: number // 1-based
  name?: string
  snippet?: SourceSnippet // when the map carries the source's code
}

interface Section {
  line: number // 0-based offset of the section in the generated file
  column: number
  map: DecodedMap
}

interface DecodedMap {
  sources: string[]
  names: string[]
  // Per generated line: segments [generatedColumn, sourceIndex, sourceLine, sourceColumn, nameIndex?], all 0-based.
  lines: number[][][]
  sections?: Section[]
  // The sources' own code, when the map carries it (sourcesContent), split into lines on first use.
  contents?: (string | null)[]
  contentLines?: (string[] | undefined)[]
}

export type SourceMap = DecodedMap

/** A few lines of the original code around a position: what's shown when hovering a frame. */
export interface SourceSnippet {
  start: number // 1-based number of lines[0]
  lines: string[]
  focus: number // 1-based line the frame points at
}

const SNIPPET_RADIUS = 2 // two lines either side: five lines in all
const MAX_SNIPPET_LINE = 200

function snippetOf(map: DecodedMap, sourceIndex: number, line: number): SourceSnippet | undefined {
  const content = map.contents?.[sourceIndex]
  if (typeof content !== "string") return undefined
  map.contentLines ??= []
  const all = (map.contentLines[sourceIndex] ??= content.split(/\r\n?|\n/))
  if (line > all.length) return undefined
  const start = Math.max(1, line - SNIPPET_RADIUS)
  const end = Math.min(all.length, line + SNIPPET_RADIUS)
  const lines = all.slice(start - 1, end).map((l) => (l.length > MAX_SNIPPET_LINE ? `${l.slice(0, MAX_SNIPPET_LINE - 1)}…` : l))
  return { start, lines, focus: line }
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
const B64_VALUE = new Map([...B64].map((c, i) => [c, i]))

// One line of "mappings": comma-separated segments of base64 VLQ numbers. The
// fields after the first are relative to the previous segment's, across lines.
function decodeMappings(mappings: string): number[][][] {
  const lines: number[][][] = []
  const state = [0, 0, 0, 0, 0] // source, sourceLine, sourceColumn, name carry over lines
  for (const lineText of mappings.split(";")) {
    const segments: number[][] = []
    let column = 0
    for (const segmentText of lineText.split(",")) {
      if (!segmentText) continue
      const values: number[] = []
      let value = 0
      let shift = 0
      for (const ch of segmentText) {
        const digit = B64_VALUE.get(ch)
        if (digit === undefined) throw new Error("Not a valid source map: bad character in mappings")
        value += (digit & 31) << shift
        if (digit & 32) shift += 5
        else {
          values.push(value & 1 ? -(value >>> 1) : value >>> 1)
          value = 0
          shift = 0
        }
      }
      if (!values.length) continue
      column += values[0]!
      if (values.length >= 4) {
        state[0] += values[1]!
        state[1] += values[2]!
        state[2] += values[3]!
        if (values.length >= 5) state[3] += values[4]!
        segments.push(values.length >= 5 ? [column, state[0], state[1], state[2], state[3]] : [column, state[0], state[1], state[2]])
      }
    }
    segments.sort((a, b) => a[0]! - b[0]!)
    lines.push(segments)
  }
  return lines
}

const asStrings = (v: unknown): string[] => (Array.isArray(v) ? v.map((s) => (typeof s === "string" ? s : "")) : [])

/** A source map from its JSON (text or parsed). Throws when it isn't one. */
export function parseSourceMap(json: string | unknown): SourceMap {
  const raw = (typeof json === "string" ? JSON.parse(json.replace(/^\)\]\}'[^\n]*\n/, "")) : json) as Record<string, unknown>
  if (!raw || typeof raw !== "object" || raw.version !== 3) throw new Error("Not a version 3 source map")
  if (Array.isArray(raw.sections)) {
    const sections: Section[] = raw.sections.map((s: { offset?: { line?: number; column?: number }; map?: unknown }) => ({
      line: Number(s.offset?.line) || 0,
      column: Number(s.offset?.column) || 0,
      map: parseSourceMap(s.map),
    }))
    return { sources: [], names: [], lines: [], sections }
  }
  if (typeof raw.mappings !== "string") throw new Error("Not a valid source map: no mappings")
  const root = typeof raw.sourceRoot === "string" && raw.sourceRoot ? raw.sourceRoot.replace(/\/?$/, "/") : ""
  return {
    sources: asStrings(raw.sources).map((s) => (root && !/^[a-z][\w+.-]*:/i.test(s) && !s.startsWith("/") ? root + s : s)),
    names: asStrings(raw.names),
    lines: decodeMappings(raw.mappings),
    ...(Array.isArray(raw.sourcesContent) ? { contents: raw.sourcesContent.map((c: unknown) => (typeof c === "string" ? c : null)) } : {}),
  }
}

/**
 * The original position of a generated one. line and column as a stack trace
 * gives them: both 1-based. Null when the map has nothing there.
 */
export function originalPosition(map: SourceMap, line: number, column: number): OriginalPosition | null {
  if (!(line >= 1) || !(column >= 1)) return null
  const l = line - 1
  const c = column - 1
  if (map.sections) {
    // The last section that starts at or before the position.
    let pick: Section | undefined
    for (const s of map.sections) if (s.line < l || (s.line === l && s.column <= c)) pick = s
    if (!pick) return null
    return originalPosition(pick.map, l - pick.line + 1, (l === pick.line ? c - pick.column : c) + 1)
  }
  const segments = map.lines[l]
  if (!segments?.length) return null
  // The last segment at or before the column (binary search).
  let lo = 0
  let hi = segments.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (segments[mid]![0]! <= c) {
      found = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  const seg = segments[found]
  if (!seg || seg.length < 4) return null
  const source = map.sources[seg[1]!]
  if (!source) return null
  const name = seg.length >= 5 ? map.names[seg[4]!] : undefined
  const snippet = snippetOf(map, seg[1]!, seg[2]! + 1)
  return { source, path: sourcePath(source), line: seg[2]! + 1, column: seg[3]! + 1, ...(name ? { name } : {}), ...(snippet ? { snippet } : {}) }
}

/**
 * A map's source name as a path to look for in a repository:
 * "webpack://my-app/./src/a.tsx" → "src/a.tsx", "../../src/a.tsx" → "src/a.tsx",
 * "/@fs/C:/work/app/src/a.tsx" → "C:/work/app/src/a.tsx", "/src/a.tsx?t=1" → "src/a.tsx".
 */
export function sourcePath(source: string): string {
  let s = source.trim().replace(/\\/g, "/").replace(/[?#].*$/, "")
  s = s.replace(/^webpack:\/\/[^/]*\//i, "").replace(/^(?:vite|rollup|turbopack|ng|file):\/*/i, "/")
  s = s.replace(/^[a-z][\w+.-]*:\/\/[^/]*/i, "") // any other scheme and host
  if (s.startsWith("/@fs/")) return s.slice(5)
  s = s.replace(/^(?:\.{1,2}\/)+/, "").replace(/^\/+/, "")
  return s.replace(/\/\.\//g, "/")
}

/** The map's address from the script's last sourceMappingURL comment (or a SourceMap header), or null. */
export function sourceMapAddress(scriptText: string, scriptUrl: string, header?: string | null): string | null {
  const tail = scriptText.slice(-4000)
  const m = [...tail.matchAll(/\/[/*][#@]\s*sourceMappingURL=([^\s'"*]+)/g)].pop()
  const ref = header?.trim() || m?.[1]
  if (!ref) return null
  if (ref.startsWith("data:")) return ref
  try {
    return new URL(ref, scriptUrl).href
  } catch {
    return null
  }
}

/** The JSON in a data: URL source map (base64 or not). */
export function dataUrlText(dataUrl: string): string {
  const comma = dataUrl.indexOf(",")
  const meta = dataUrl.slice(5, comma)
  const body = dataUrl.slice(comma + 1)
  if (!/;base64$/i.test(meta)) return decodeURIComponent(body)
  const binary = atob(body)
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

// ── Resolving a stack's frames ──────────────────────────────────────────────

/** How a frame was resolved, for the inspector to say why it shows what it shows. */
export type TraceStatus =
  | "resolved" // shown as the original file and line
  | "no-map" // the script has no source map (or its map isn't published)
  | "unreachable" // the script or its map couldn't be fetched (no access, offline, CORS)
  | "bad-map" // the map couldn't be read
  | "not-mapped" // the map has nothing at that position
  | "not-a-script" // not a web address (an extension, eval code, native code)

export interface TracedFrame {
  at: CodeLocation
  status: TraceStatus
  original: OriginalPosition | null
  // In a library (node_modules, prebundled deps), not the app's own code.
  library: boolean
}

/** Fetches a script or a map's text; null when it can't. header: the response's SourceMap header. */
export type FetchText = (url: string) => Promise<{ text: string; header?: string | null } | null>

const LIBRARY = /(?:^|\/)node_modules\/|\/\.vite\/deps\/|\/deps\/|webpack\/(?:bootstrap|runtime)/i

/**
 * Turns frames into original file:line, fetching each script and its map once
 * (both are cached, failures too). The script's own sourceMappingURL comment
 * or SourceMap header is used; failing that, "<script>.map" is tried, since
 * builds often publish maps without referencing them.
 */
export function createFrameResolver(fetchText: FetchText) {
  type Loaded = { map: SourceMap } | { status: Exclude<TraceStatus, "resolved" | "not-mapped"> }
  const loaded = new Map<string, Promise<Loaded>>()

  async function readMap(address: string): Promise<Loaded> {
    const map = address.startsWith("data:") ? { text: dataUrlText(address) } : await fetchText(address).catch(() => null)
    if (!map) return { status: "unreachable" }
    try {
      return { map: parseSourceMap(map.text) }
    } catch {
      return { status: "bad-map" }
    }
  }

  async function load(scriptUrl: string): Promise<Loaded> {
    const script = await fetchText(scriptUrl).catch(() => null)
    if (!script) return { status: "unreachable" }
    const address = sourceMapAddress(script.text, scriptUrl, script.header)
    if (address) return readMap(address)
    const guess = await readMap(`${scriptUrl}.map`)
    return "map" in guess ? guess : { status: "no-map" }
  }

  return {
    async resolve(frame: { file: string; line: number; col?: number }, scriptUrl: string): Promise<TracedFrame> {
      const bundle: CodeLocation = { path: frame.file, line: frame.line, ...(frame.col ? { column: frame.col } : {}), resolved: false }
      const library = LIBRARY.test(frame.file)
      if (!/^https?:\/\//i.test(scriptUrl)) return { at: bundle, status: "not-a-script", original: null, library }
      let pending = loaded.get(scriptUrl)
      if (!pending) {
        pending = load(scriptUrl)
        loaded.set(scriptUrl, pending)
      }
      const got = await pending
      if (!("map" in got)) return { at: bundle, status: got.status, original: null, library }
      const original = originalPosition(got.map, frame.line, frame.col ?? 1)
      if (!original) return { at: bundle, status: "not-mapped", original: null, library }
      return {
        at: { path: original.path, line: original.line, column: original.column, resolved: true },
        status: "resolved",
        original,
        library: library || LIBRARY.test(original.path),
      }
    },
  }
}

export type FrameResolver = ReturnType<typeof createFrameResolver>

// ── Opening a frame in VS Code ──────────────────────────────────────────────

/** Where a frame points: the original file when a map resolved it, else the bundle. */
export interface CodeLocation {
  path: string // "src/components/UserList.tsx", or "/assets/index-3f2a.js" when not resolved
  line: number
  column?: number
  resolved: boolean // false: still the bundle's position (VS Code tries the local build's maps)
}

/**
 * vscode://…/open?path=…&line=…: the ServiceDesk4u VS Code extension opens the
 * file at that line, in the workspace folder whose git remote is one of the
 * project's repositories (vscode-extension/src/trace/openLocation.ts).
 */
export function vscodeOpenLink(at: CodeLocation, repositories: readonly string[] = []): string {
  const q = new URLSearchParams({ path: at.path.slice(0, 500), line: String(Math.max(1, Math.round(at.line))) })
  if (at.column) q.set("col", String(Math.max(1, Math.round(at.column))))
  if (!at.resolved) q.set("bundle", "1")
  const repos = repositories.filter(Boolean).slice(0, 10)
  if (repos.length) q.set("repo", repos.join(","))
  return `vscode://${VSCODE_EXTENSION_ID}/open?${q.toString()}`
}
