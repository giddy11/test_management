// src/shared/clickShotStore.ts
// The screenshots taken at each click while a flow video is recorded
// (background/clickShots.ts), kept until the video is saved to the project and
// they are sent with it (sidepanel/flowVideo.ts). Their own small IndexedDB
// database in the extension's origin: a picture is too big for chrome.storage.
//
// A shot is keyed by the recording it belongs to (the flow video draft's id).
const DB = "servicedesk4u-clickshots";
const SHOTS = "shots";

// A recording keeps at most this many. The server takes 100 a video
// (MAX_SHOTS in modules/flowVideo/services/flowVideoShot.service.js); a guide
// longer than this is better as two videos.
export const MAX_SHOTS_PER_RECORDING = 60;

export interface StoredShot {
  id: string;
  draftId: string;
  atMs: number; // from the start of the video
  x: number | null; // where the pointer was, as a fraction of the picture (0..1)
  y: number | null;
  label: string; // Click “New project”
  pageUrl?: string;
  width: number;
  height: number;
  blob: Blob; // a JPEG
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const store = req.result.createObjectStore(SHOTS, { keyPath: "id" });
      store.createIndex("byDraft", "draftId");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Couldn't open the screenshot store."));
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(SHOTS, mode);
      const req = fn(tx.objectStore(SHOTS));
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = () => reject(tx.error ?? new Error("The screenshot store failed."));
      tx.onabort = () => reject(tx.error ?? new Error("The screenshot store failed."));
    });
  } finally {
    db.close();
  }
}

export async function putShot(shot: StoredShot): Promise<void> {
  await run("readwrite", (s) => s.put(shot));
}

export async function countShots(draftId: string): Promise<number> {
  return (await run("readonly", (s) => s.index("byDraft").count(draftId))) ?? 0;
}

// In the order they happened.
export async function listShots(draftId: string): Promise<StoredShot[]> {
  const all = (await run<StoredShot[]>("readonly", (s) => s.index("byDraft").getAll(draftId))) ?? [];
  return all.sort((a, b) => a.atMs - b.atMs);
}

export async function deleteShot(id: string): Promise<void> {
  await run("readwrite", (s) => s.delete(id));
}

export async function deleteShots(draftId: string): Promise<void> {
  await run("readwrite", (s) => {
    const req = s.index("byDraft").openKeyCursor(IDBKeyRange.only(draftId));
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      s.delete(cursor.primaryKey);
      cursor.continue();
    };
  });
}

// Everything except the shots of the recordings in `keep`: for when the browser
// starts, and a recording that was never saved left its pictures behind.
export async function pruneShots(keep: string[]): Promise<void> {
  await run("readwrite", (s) => {
    const req = s.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      if (!keep.includes((cursor.value as StoredShot).draftId)) cursor.delete();
      cursor.continue();
    };
  });
}
