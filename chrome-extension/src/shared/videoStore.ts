// src/shared/videoStore.ts
// The screen recordings of testing sessions. The side panel records the screen
// and saves what it has every few seconds; the session page plays it back. They
// live in their own IndexedDB database in the extension's origin (a recording is
// far bigger than anything else the extension keeps) and never leave the
// browser unless the tester downloads the file.
//
// One recording is one file (a MediaRecorder run); a session has more than one
// when the tester stopped and started again. Only the newest KEEP_SESSIONS
// sessions keep their video.
const DB = "servicedesk4u-video";
const CHUNKS = "chunks"; // keyed [sessionId, n, seq]
const META = "meta"; // keyed sessionId
export const KEEP_SESSIONS = 3;
// A recording stops by itself past this: a few hours of a busy screen is more
// than a browser should be asked to keep.
export const MAX_RECORDING_BYTES = 500_000_000;

export interface Recording {
  n: number;
  startedAt: number; // epoch ms: the same clock as the session's timeline
  endedAt: number; // the newest saved chunk
  mime: string;
  bytes: number;
  chunks: number;
}

export interface VideoMeta {
  sessionId: string;
  createdAt: number;
  recordings: Recording[];
}

interface StoredChunk {
  sessionId: string;
  n: number;
  seq: number;
  blob: Blob;
}

let opening: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(CHUNKS, { keyPath: ["sessionId", "n", "seq"] });
      req.result.createObjectStore(META, { keyPath: "sessionId" });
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
        tx.onabort = () => reject(tx.error ?? new Error("Video storage transaction aborted"));
      })
  );
}

const sessionRange = (sessionId: string) => IDBKeyRange.bound([sessionId, 0, 0], [sessionId, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]);
const recordingRange = (sessionId: string, n: number) => IDBKeyRange.bound([sessionId, n, 0], [sessionId, n, Number.MAX_SAFE_INTEGER]);

// Starts a recording for the session (making room first) and returns its number.
export async function beginRecording(sessionId: string, startedAt: number, mime: string): Promise<number> {
  await pruneVideos(sessionId);
  const n = await transaction<number>("readwrite", (_chunks, metas, done) => {
    const read = metas.get(sessionId);
    read.onsuccess = () => {
      const meta = (read.result as VideoMeta | undefined) ?? { sessionId, createdAt: Date.now(), recordings: [] };
      const next = (meta.recordings.at(-1)?.n ?? 0) + 1;
      meta.recordings.push({ n: next, startedAt, endedAt: startedAt, mime, bytes: 0, chunks: 0 });
      metas.put(meta);
      done(next);
    };
  });
  return n!;
}

// Saves the next piece of a recording; resolves to the recording's size so far.
export async function saveChunk(sessionId: string, n: number, blob: Blob, at: number): Promise<number> {
  const bytes = await transaction<number>("readwrite", (chunks, metas, done) => {
    const read = metas.get(sessionId);
    read.onsuccess = () => {
      const meta = read.result as VideoMeta | undefined;
      const rec = meta?.recordings.find((r) => r.n === n);
      if (!meta || !rec) return done(0); // thrown away while recording
      chunks.put({ sessionId, n, seq: rec.chunks, blob } satisfies StoredChunk);
      rec.chunks++;
      rec.bytes += blob.size;
      rec.endedAt = Math.max(rec.endedAt, at);
      metas.put(meta);
      done(rec.bytes);
    };
  });
  return bytes ?? 0;
}

export async function videoMeta(sessionId: string): Promise<VideoMeta | null> {
  const meta = await transaction<VideoMeta | undefined>("readonly", (_chunks, metas, done) => {
    const read = metas.get(sessionId);
    read.onsuccess = () => done(read.result as VideoMeta | undefined);
  });
  return meta?.recordings.some((r) => r.chunks > 0) ? meta : null;
}

// One recording as a file, its pieces joined in order.
export async function videoFile(sessionId: string, n: number): Promise<Blob | null> {
  const meta = await videoMeta(sessionId);
  const rec = meta?.recordings.find((r) => r.n === n);
  if (!rec) return null;
  const pieces = await transaction<StoredChunk[]>("readonly", (chunks, _metas, done) => {
    const all = chunks.getAll(recordingRange(sessionId, n));
    all.onsuccess = () => done(all.result as StoredChunk[]);
  });
  return pieces?.length ? new Blob(pieces.map((p) => p.blob), { type: rec.mime }) : null;
}

export async function deleteVideo(sessionId: string): Promise<void> {
  await transaction<void>("readwrite", (chunks, metas) => {
    chunks.delete(sessionRange(sessionId));
    metas.delete(sessionId);
  });
}

// Keeps the newest KEEP_SESSIONS sessions' video (counting `current`, which is
// about to record) and deletes the rest.
export async function pruneVideos(current?: string): Promise<void> {
  const all = (await transaction<VideoMeta[]>("readonly", (_chunks, metas, done) => {
    const read = metas.getAll();
    read.onsuccess = () => done(read.result as VideoMeta[]);
  })) ?? [];
  const keep = new Set(
    all
      .filter((m) => m.sessionId !== current)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, current ? KEEP_SESSIONS - 1 : KEEP_SESSIONS)
      .map((m) => m.sessionId)
  );
  for (const m of all) if (m.sessionId !== current && !keep.has(m.sessionId)) await deleteVideo(m.sessionId);
}

// Which recording covers a moment of the session, and how far into it that is.
export function recordingAt(meta: VideoMeta, t: number): { n: number; seconds: number } | null {
  const rec = meta.recordings.find((r) => r.chunks > 0 && t >= r.startedAt - 1000 && t <= r.endedAt + 1000);
  return rec ? { n: rec.n, seconds: Math.max(0, (t - rec.startedAt) / 1000) } : null;
}

export const recordingSeconds = (r: Recording) => Math.max(0, (r.endedAt - r.startedAt) / 1000);
