// src/shared/flowVideoDraft.ts
// The flow video being made, shared by the side panel's card
// (sidepanel/flowVideo.ts) and the recording tab (recorder/recorder.ts).
// The recording runs in its own tab, so it goes on when the side panel is
// closed. The two talk through this one entry in chrome.storage.local: each
// writes what it changed and repaints when the other does. (Not messages: the
// background answers every message, and the panel may not be open.)
//
//   waiting   the recording tab is open; the tester hasn't picked a screen yet
//   recording the recording tab is recording
//   done      it stopped; the video is in the video store (shared/videoStore.ts)
export const DRAFT_KEY = "flowVideo:draft";

export interface FlowVideoDraft {
  id: string; // the recording's id in the video store
  title: string;
  description?: string;
  projectId: string | null;
  pageUrl?: string;
  wantVoice: boolean;
  wantTabSound: boolean;
  wantShots?: boolean; // a screenshot at every click (background/clickShots.ts)
  wantTranscript?: boolean; // write down what is said (recorder/recorder.ts, shared/speechTranscript.ts)
  state: "waiting" | "recording" | "done";
  createdAt?: number;
  appTabId?: number; // the tab the tester started from, to go back to
  windowId?: number;
  recorderTabId?: number;
  startedAt?: number;
  voice?: boolean; // what the recording actually has
  tabSound?: boolean;
  note?: string; // e.g. why the voice is missing
  transcribing?: boolean; // a transcript is being written (the recording tab started it)
  transcript?: string; // what was said, "[m:ss] words" a line; set when the recording stops
  transcriptNote?: string; // why the transcript stopped early, if it did
  stopRequested?: boolean; // Stop was pressed in the side panel
}

export async function getDraft(): Promise<FlowVideoDraft | null> {
  return ((await chrome.storage.local.get(DRAFT_KEY))[DRAFT_KEY] as FlowVideoDraft | undefined) ?? null;
}

export function setDraft(d: FlowVideoDraft | null): Promise<void> {
  return d ? chrome.storage.local.set({ [DRAFT_KEY]: d }) : chrome.storage.local.remove(DRAFT_KEY);
}

// Changes the draft with this id; nothing if it's gone or another one replaced it.
export async function updateDraft(id: string, patch: Partial<FlowVideoDraft>): Promise<FlowVideoDraft | null> {
  const d = await getDraft();
  if (!d || d.id !== id) return null;
  const next = { ...d, ...patch };
  await setDraft(next);
  return next;
}

export function onDraftChange(fn: (d: FlowVideoDraft | null) => void): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && DRAFT_KEY in changes) fn((changes[DRAFT_KEY]!.newValue as FlowVideoDraft | undefined) ?? null);
  });
}

// Whether the recording tab is still open.
export async function recorderOpen(d: FlowVideoDraft): Promise<boolean> {
  if (d.recorderTabId === undefined) return false;
  try {
    await chrome.tabs.get(d.recorderTabId);
    return true;
  } catch {
    return false;
  }
}
