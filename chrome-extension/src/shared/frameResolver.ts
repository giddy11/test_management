// src/shared/frameResolver.ts
// Stack frames → the original file:line, through the site's own source maps
// (FR-20261208-424), for the inspector and the report page. Fetched from an
// extension page, which can read a site once recording is turned on for it.
// Scripts and maps are only read, never sent anywhere. One cache per page.
import { frameAddresses, stackFrames, withMappedFrames, type MappedLocation } from "../../../client/src/lib/browserLog";
import { createFrameResolver } from "../../../client/src/lib/sourceMap";
import type { Capture } from "./types";

const MAX_BYTES = 30 * 1024 * 1024; // a script or map larger than this isn't read

export const frameResolver = createFrameResolver(async (url) => {
  const res = await fetch(url, { credentials: "include", cache: "force-cache" }).catch(() => null);
  if (!res?.ok) return null;
  if (Number(res.headers.get("content-length")) > MAX_BYTES) return null;
  const text = await res.text().catch(() => null);
  return text === null || text.length > MAX_BYTES ? null : { text, header: res.headers.get("SourceMap") ?? res.headers.get("X-SourceMap") };
});

const MAX_FRAMES = 8;
const MAX_MESSAGES = 40; // distinct messages resolved per capture
const WAIT_MS = 8000; // a report doesn't wait longer than this for the maps

/** The original locations of a message's frames (null where there's no map). */
export async function mapMessage(message: string, page: string): Promise<(MappedLocation | null)[]> {
  const frames = stackFrames(message).slice(0, MAX_FRAMES);
  const addresses = frameAddresses(message, page);
  const traced = await Promise.all(frames.map((f, i) => frameResolver.resolve(f, addresses[i] ?? f.file)));
  return traced.map((t) => (t.status === "resolved" ? { path: t.at.path, line: t.at.line, ...(t.at.column ? { column: t.at.column } : {}) } : null));
}

const done = new WeakMap<Capture, Promise<void>>();

// "https://app.test/src/a.tsx" → "/src/a.tsx"
const withoutHost = (address: string) => address.replace(/^[a-z][\w+.-]*:\/\/[^/]*/i, "");

/**
 * Writes each console error's original file:line after its frames, in the
 * capture itself, so browser-log.txt and the replay's page log carry them and
 * the web app shows them without fetching anything. Started when the report
 * page opens; the upload waits for it, but no longer than WAIT_MS.
 */
export function mapCaptureFrames(capture: Capture): Promise<void> {
  let pending = done.get(capture);
  if (!pending) {
    pending = (async () => {
      if (!capture.recording || !/^https?:/i.test(capture.url)) return;
      const page = capture.url;
      const messages = [...new Set(capture.log.console.map((c) => c.message).filter((m) => stackFrames(m).length))].slice(0, MAX_MESSAGES);
      const mapped = new Map<string, string>();
      await Promise.all(
        messages.map(async (m) => {
          const locations = await mapMessage(m, page).catch(() => []);
          if (locations.some(Boolean)) mapped.set(m, withMappedFrames(m, locations));
        })
      );
      for (const c of capture.log.console) c.message = mapped.get(c.message) ?? c.message;
      // A click's element position from React 19's stack is a script position: map it too.
      await Promise.all(
        capture.log.steps.slice(-200).map(async (s) => {
          const src = s.trace?.source;
          if (!src?.bundled || !src.line) return;
          const t = await frameResolver.resolve({ file: withoutHost(src.path), line: src.line, ...(src.column ? { col: src.column } : {}) }, src.path).catch(() => null);
          if (t?.status === "resolved") s.trace!.source = { path: t.at.path, line: t.at.line, ...(t.at.column ? { column: t.at.column } : {}) };
          // Not mapped: the address's path, still a script position (VS Code tries the local build).
          else s.trace!.source = { ...src, path: withoutHost(src.path) };
        })
      );
    })().catch(() => undefined);
    done.set(capture, pending);
  }
  return Promise.race([pending, new Promise<void>((resolve) => setTimeout(resolve, WAIT_MS))]);
}
