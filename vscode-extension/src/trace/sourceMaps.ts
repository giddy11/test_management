// src/trace/sourceMaps.ts — reading source maps (v3): a minified stack frame
// to the original file and line (FR-20261208-424, code-to-browser traceability).
// Used when the browser couldn't resolve a frame (the site publishes no maps)
// and the developer's local build has the map next to the bundle.
//
// A copy of the decoder in client/src/lib/sourceMap.ts (this package can't
// import from there): keep the two in step. No VS Code imports. The client's
// copy also keeps the maps' sourcesContent for the code shown on hover; this
// one leaves it out, since VS Code opens the file itself.

export interface OriginalPosition {
  source: string // as the map names it: "webpack://app/./src/a.tsx", "../../src/a.tsx"
  path: string // cleaned up for finding it in a repository: "src/a.tsx"
  line: number // 1-based
  column: number // 1-based
  name?: string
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
}

export type SourceMap = DecodedMap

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
  return { source, path: sourcePath(source), line: seg[2]! + 1, column: seg[3]! + 1, ...(name ? { name } : {}) }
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
