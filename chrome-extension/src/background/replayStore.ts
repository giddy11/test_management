// src/background/replayStore.ts
// The session replay of each recorded tab. The page streams its rrweb events
// here every couple of seconds (pageHook.ts → recorder.ts → background), so
// the replay survives page loads and covers everything since recording was
// turned on, not just the last minute. It lives in its own IndexedDB database,
// away from the captures, and is wiped when:
//   - recording is turned off for the site (the "reset"), or replays are
//     turned off in Settings
//   - the tab is closed
//   - the browser starts: nothing is kept between browser sessions.
// To stay bounded it keeps at most MAX_MINUTES and MAX_BYTES per tab, dropping
// the oldest *segment* (a full snapshot and what followed) so what's left still
// begins with a snapshot and plays.
import type { ReplayChunk } from "../content/bridge";

export const MAX_MINUTES = 30;
const MAX_AGE_MS = MAX_MINUTES * 60_000;
export const MAX_BYTES = 40_000_000;
// One runaway segment (a page mutating constantly) can't be trimmed from the
// front, so past this the rest of that segment is ignored.
const MAX_SEGMENT_BYTES = 3 * MAX_BYTES;

const DB = "servicedesk4u-replay";
const CHUNKS = "chunks"; // keyed [tabId, seq]
const META = "meta"; // keyed tabId

export interface Segment {
  seg: number;
  from: number; // first and last chunk sequence number
  to: number;
  bytes: number;
  t0: number;
}

export interface Meta {
  tabId: number;
  nextSeq: number;
  last: number; // time of the newest event
  bytes: number;
  segs: Segment[]; // oldest first
}

interface StoredChunk {
  tabId: number;
  seq: number;
  seg: number;
  n: number;
  json: string;
}

// The bookkeeping for adding a chunk, apart from the database: the new meta,
// the sequence number to store it under, and the segments that fell out. Null:
// the chunk is ignored (see MAX_SEGMENT_BYTES).
// rrweb opens every segment with a Meta event (type 4), then the page itself.
const opensSegment = (json: string) => /^\[\s*\{\s*"type"\s*:\s*4\s*[,}]/.test(json);

export function plan(current: Meta | undefined, tabId: number, c: ReplayChunk): { meta: Meta; seq: number; dropped: Segment[] } | null {
  const meta: Meta = current ? { ...current, segs: current.segs.map((s) => ({ ...s })) } : { tabId, nextSeq: 0, last: 0, bytes: 0, segs: [] };
  const size = c.json.length;
  const tail = meta.segs[meta.segs.length - 1];
  // The rest of a segment whose start isn't kept (it was cleared, or sent before
  // the store was listening) can't be played: wait for the next one.
  if (tail?.seg !== c.seg && !opensSegment(c.json)) return null;
  if (tail && tail.seg === c.seg && tail.bytes + size > MAX_SEGMENT_BYTES) return null;

  const seq = meta.nextSeq++;
  if (tail && tail.seg === c.seg) {
    tail.to = seq;
    tail.bytes += size;
  } else {
    meta.segs.push({ seg: c.seg, from: seq, to: seq, bytes: size, t0: c.t0 });
  }
  meta.bytes += size;
  meta.last = Math.max(meta.last, c.t1);

  const dropped: Segment[] = [];
  while (meta.segs.length > 1 && (meta.bytes > MAX_BYTES || meta.last - meta.segs[0]!.t0 > MAX_AGE_MS)) {
    const old = meta.segs.shift()!;
    meta.bytes -= old.bytes;
    dropped.push(old);
  }
  return { meta, seq, dropped };
}

// The events of a stretch of chunks as one JSON array, without parsing them.
export function join(chunks: { json: string }[]): string {
  return `[${chunks
    .map((c) => c.json.slice(1, -1))
    .filter(Boolean)
    .join(",")}]`;
}

let opening: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(CHUNKS, { keyPath: ["tabId", "seq"] });
      req.result.createObjectStore(META, { keyPath: "tabId" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      opening = null;
      reject(req.error);
    };
  });
  return opening;
}

function transaction<T>(mode: IDBTransactionMode, work: (chunks: IDBObjectStore, meta: IDBObjectStore, done: (value: T) => void) => void): Promise<T | undefined> {
  return db().then(
    (d) =>
      new Promise<T | undefined>((resolve, reject) => {
        const tx = d.transaction([CHUNKS, META], mode);
        let value: T | undefined;
        work(tx.objectStore(CHUNKS), tx.objectStore(META), (v) => (value = v));
        tx.oncomplete = () => resolve(value);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error("Replay storage transaction aborted"));
      })
  );
}

const range = (tabId: number, from = 0, to = Number.MAX_SAFE_INTEGER) => IDBKeyRange.bound([tabId, from], [tabId, to]);

export async function appendChunk(tabId: number, c: ReplayChunk): Promise<void> {
  await transaction<void>("readwrite", (chunks, metas) => {
    const read = metas.get(tabId);
    read.onsuccess = () => {
      const next = plan(read.result as Meta | undefined, tabId, c);
      if (!next) return;
      chunks.put({ tabId, seq: next.seq, seg: c.seg, n: c.n, json: c.json } satisfies StoredChunk);
      for (const old of next.dropped) chunks.delete(range(tabId, old.from, old.to));
      metas.put(next.meta);
    };
  });
}

export interface ReplayInfo {
  seconds: number; // from the first event kept to the last
  bytes: number;
  minutes: number; // the most that is kept
}

export async function replayInfo(tabId: number): Promise<ReplayInfo | null> {
  const meta = await transaction<Meta | undefined>("readonly", (_chunks, metas, done) => {
    const read = metas.get(tabId);
    read.onsuccess = () => done(read.result as Meta | undefined);
  });
  const first = meta?.segs[0];
  return meta && first ? { seconds: Math.max(0, Math.round((meta.last - first.t0) / 1000)), bytes: meta.bytes, minutes: MAX_MINUTES } : null;
}

// Everything kept for the tab, as one rrweb events array.
export async function assemble(tabId: number): Promise<{ json: string; events: number; seconds: number } | null> {
  const found = await transaction<{ meta: Meta | undefined; chunks: StoredChunk[] }>("readonly", (chunks, metas, done) => {
    const read = metas.get(tabId);
    read.onsuccess = () => {
      const meta = read.result as Meta | undefined;
      if (!meta?.segs.length) return done({ meta: undefined, chunks: [] });
      const all = chunks.getAll(range(tabId, meta.segs[0]!.from, meta.nextSeq));
      all.onsuccess = () => done({ meta, chunks: all.result as StoredChunk[] });
    };
  });
  if (!found?.meta || !found.chunks.length) return null;
  const events = found.chunks.reduce((sum, c) => sum + c.n, 0);
  const seconds = Math.max(0, Math.round((found.meta.last - found.meta.segs[0]!.t0) / 1000));
  return { json: join(found.chunks), events, seconds };
}

export async function clearReplay(tabId: number): Promise<void> {
  await transaction<void>("readwrite", (chunks, metas) => {
    chunks.delete(range(tabId));
    metas.delete(tabId);
  });
}

export async function clearAllReplays(): Promise<void> {
  await transaction<void>("readwrite", (chunks, metas) => {
    chunks.clear();
    metas.clear();
  });
}
