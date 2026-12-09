// src/shared/captureStore.ts
// Captures (screenshot, page log, session replay) live in IndexedDB in the
// extension's own origin, shared by the service worker and the extension's
// pages. chrome.storage.session holds 10 MB in all, which one retina
// full-page screenshot or a busy minute of replay can fill on its own;
// IndexedDB has room for both. Only the newest few captures are kept.
import type { Capture, Draft } from "./types";

const DB = "servicedesk4u";
// 2: v3 added accessibility scans, recorded flows and testing sessions.
// 3: responsive layout checks.
const VERSION = 3;
const CAPTURES = "captures";
const DRAFTS = "drafts";
const KEEP_CAPTURES = 8;

// v3 stores, all keyed by id with a createdAt index. Session screenshots are
// kept apart from their session so adding a note doesn't rewrite megabytes.
// Layout checks hold a stitched screenshot per width, so fewer are kept.
export type ItemStore = "scans" | "flows" | "sessions" | "shots" | "layouts";
const ITEM_STORES: ItemStore[] = ["scans", "flows", "sessions", "shots", "layouts"];
const KEEP: Record<ItemStore, number> = { scans: 10, flows: 20, sessions: 20, shots: 400, layouts: 6 };

let opening: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains(CAPTURES)) d.createObjectStore(CAPTURES, { keyPath: "id" }).createIndex("createdAt", "createdAt");
      if (!d.objectStoreNames.contains(DRAFTS)) d.createObjectStore(DRAFTS, { keyPath: "id" });
      for (const name of ITEM_STORES) if (!d.objectStoreNames.contains(name)) d.createObjectStore(name, { keyPath: "id" }).createIndex("createdAt", "createdAt");
    };
    req.onsuccess = () => {
      // A newer version (after an update) is waiting for this connection to close.
      req.result.onversionchange = () => {
        req.result.close();
        opening = null;
      };
      resolve(req.result);
    };
    req.onerror = () => {
      opening = null;
      reject(req.error);
    };
  });
  return opening;
}

function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return db().then(
    (d) =>
      new Promise<T | undefined>((resolve, reject) => {
        const tx = d.transaction(store, mode);
        const req = fn(tx.objectStore(store));
        tx.oncomplete = () => resolve(req ? req.result : undefined);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error("Storage transaction aborted"));
      })
  );
}

export async function saveCapture(capture: Capture): Promise<void> {
  await run(CAPTURES, "readwrite", (s) => s.put(capture));
  // Drop the oldest beyond KEEP_CAPTURES.
  const keys = ((await run(CAPTURES, "readonly", (s) => s.index("createdAt").getAllKeys())) ?? []) as string[];
  const extra = keys.slice(0, Math.max(0, keys.length - KEEP_CAPTURES));
  if (extra.length) await run(CAPTURES, "readwrite", (s) => void extra.forEach((k) => s.delete(k)));
}

export async function getCapture(id: string): Promise<Capture | undefined> {
  return (await run<Capture>(CAPTURES, "readonly", (s) => s.get(id))) ?? undefined;
}

export async function updateCapture(id: string, patch: Partial<Capture>): Promise<Capture | undefined> {
  const current = await getCapture(id);
  if (!current) return undefined;
  const next = { ...current, ...patch, id };
  await run(CAPTURES, "readwrite", (s) => s.put(next));
  return next;
}

export async function deleteCapture(id: string): Promise<void> {
  await run(CAPTURES, "readwrite", (s) => s.delete(id));
}

// Starting points for create.html (a selection to turn into a feature or IT
// request), kept the same way so a long selection never hits a URL limit.
export async function saveDraft(draft: Draft): Promise<void> {
  // Drafts are deleted once sent; ones abandoned for a week go here.
  const all = ((await run<Draft[]>(DRAFTS, "readonly", (s) => s.getAll())) ?? []) as Draft[];
  const old = all.filter((d) => Date.now() - d.createdAt > 7 * 24 * 3600 * 1000).map((d) => d.id);
  await run(DRAFTS, "readwrite", (s) => {
    old.forEach((id) => s.delete(id));
    s.put(draft);
  });
}

export async function deleteDraft(id: string): Promise<void> {
  await run(DRAFTS, "readwrite", (s) => s.delete(id));
}

export async function takeDraft(id: string): Promise<Draft | undefined> {
  const draft = (await run<Draft>(DRAFTS, "readonly", (s) => s.get(id))) ?? undefined;
  return draft;
}

// ── v3: scans, flows, sessions ───────────────────────────────────────────────

export async function putItem<T extends { id: string; createdAt: number }>(store: ItemStore, item: T): Promise<void> {
  await run(store, "readwrite", (s) => s.put(item));
  const keys = ((await run(store, "readonly", (s) => s.index("createdAt").getAllKeys())) ?? []) as string[];
  const extra = keys.slice(0, Math.max(0, keys.length - KEEP[store]));
  if (extra.length) await run(store, "readwrite", (s) => void extra.forEach((k) => s.delete(k)));
}

export async function getItem<T>(store: ItemStore, id: string): Promise<T | undefined> {
  return ((await run<T>(store, "readonly", (s) => s.get(id))) ?? undefined) as T | undefined;
}

export async function deleteItem(store: ItemStore, id: string): Promise<void> {
  await run(store, "readwrite", (s) => s.delete(id));
}

// Newest first.
export async function listItems<T extends { createdAt: number }>(store: ItemStore): Promise<T[]> {
  const all = ((await run<T[]>(store, "readonly", (s) => s.getAll())) ?? []) as T[];
  return all.sort((a, b) => b.createdAt - a.createdAt);
}
