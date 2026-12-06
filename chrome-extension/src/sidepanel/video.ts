// src/sidepanel/video.ts
// Recording the screen, for a flow video (flowVideo.ts) or during an
// exploratory session (explore.ts). The side panel does it
// (it's a visible page, which is what the browser's screen picker needs) and
// saves what it has every few seconds (shared/videoStore.ts), so a crash or a
// closed panel loses a few seconds, not the session. Nothing leaves the browser.
import { MAX_RECORDING_BYTES, beginRecording, saveChunk } from "../shared/videoStore";
import { type Sound, addSound } from "./sound";

const SLICE_MS = 5000;
// Enough to read a screen of text and see the pointer, small enough to keep an
// hour or two: about 7 MB a minute.
const BITS_PER_SECOND = 900_000;
// Speech stays clear at this; it adds about 0.5 MB a minute.
const AUDIO_BITS_PER_SECOND = 64_000;
const MIME_TYPES = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
const MIME_TYPES_WITH_SOUND = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];

export type Picked = { ok: true; stream: MediaStream } | { ok: false; error: string };

// Asks the browser what to record. Must run straight from a click.
// `tabSound`: also the tab's own sound (the picker then offers "Share tab audio").
// `surface`: which choice the picker opens on: one browser tab (the side panel is
// then not in the video) or a whole window (it follows the tester from tab to tab,
// side panel and tab strip included).
export async function pickScreen(tabSound = false, surface: "browser" | "window" = "window"): Promise<Picked> {
  if (!navigator.mediaDevices?.getDisplayMedia) return { ok: false, error: "This browser can't record the screen." };
  try {
    const options = {
      // Hints: the browser's picker opens on "Window", which follows the tester
      // from tab to tab (or on "Tab" when its sound is wanted: only a tab's
      // sound can be shared), and a modest frame rate and size keep the file small.
      video: { frameRate: { ideal: 12, max: 15 }, width: { max: 1600 }, height: { max: 900 }, displaySurface: tabSound ? "browser" : surface },
      audio: tabSound,
    } as DisplayMediaStreamOptions;
    return { ok: true, stream: await navigator.mediaDevices.getDisplayMedia(options) };
  } catch (e) {
    const name = (e as { name?: string })?.name;
    if (name === "NotAllowedError" || name === "AbortError") return { ok: false, error: "No screen was chosen, so nothing is being recorded." };
    return { ok: false, error: `Couldn't start the recording: ${(e as Error)?.message || name || "unknown error"}.` };
  }
}

export type StopReason = "user" | "sharing-stopped" | "limit" | "error";

export interface ActiveRecording {
  startedAt: number;
  stop(): Promise<void>;
}

// Records the stream for the session. `onStopped` runs once, after the last
// piece is saved, whatever the reason; `release` frees what feeds the stream.
export async function recordSession(sessionId: string, stream: MediaStream, onStopped: (reason: StopReason, detail?: string) => void, release: () => void = () => undefined): Promise<ActiveRecording> {
  const withSound = stream.getAudioTracks().length > 0;
  const mime = (withSound ? MIME_TYPES_WITH_SOUND : MIME_TYPES).find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
  const startedAt = Date.now();
  const n = await beginRecording(sessionId, startedAt, mime || "video/webm");
  const recorder = new MediaRecorder(stream, {
    ...(mime ? { mimeType: mime } : {}),
    videoBitsPerSecond: BITS_PER_SECOND,
    ...(withSound ? { audioBitsPerSecond: AUDIO_BITS_PER_SECOND } : {}),
  });

  // Unset when the recorder stopped by itself, which it does once its tracks
  // end (the tester pressed "Stop sharing" in the browser's own bar).
  let reason: StopReason | null = null;
  let detail: string | undefined;
  let writes: Promise<void> = Promise.resolve();
  let finished!: () => void;
  const done = new Promise<void>((resolve) => (finished = resolve));

  const stop = (why: StopReason, why2?: string) => {
    if (recorder.state === "inactive") return;
    reason = why;
    detail = why2;
    recorder.stop();
  };

  recorder.ondataavailable = (e) => {
    if (!e.data.size) return;
    const at = Date.now();
    writes = writes
      .then(() => saveChunk(sessionId, n, e.data, at))
      .then((bytes) => {
        if (bytes > MAX_RECORDING_BYTES) stop("limit");
      })
      .catch((err: unknown) => stop("error", err instanceof Error ? err.message : "the browser couldn't store it"));
  };
  recorder.onerror = () => stop("error", "the browser's recorder failed");
  recorder.onstop = () => {
    // The last piece arrives just before this; wait for it to be saved.
    void writes.then(() => {
      for (const track of stream.getTracks()) track.stop();
      release();
      onStopped(reason ?? "sharing-stopped", detail);
      finished();
    });
  };
  for (const track of stream.getVideoTracks()) track.addEventListener("ended", () => stop("sharing-stopped"));

  recorder.start(SLICE_MS);
  return {
    startedAt,
    stop: () => {
      stop("user");
      return done;
    },
  };
}

// ── What the panel shows ─────────────────────────────────────────────────────
// Kept here, not in the Explore tab, because the recording goes on when that
// tab is redrawn or the tester looks at another one.

export interface VideoNote {
  kind: "info" | "warn" | "bad";
  text: string;
}

let current: { recording: ActiveRecording; sessionId: string; sound: Sound } | null = null;
let note: VideoNote | null = null;
// One repaint per part of the panel (the session card, the flow video card),
// so a redrawn tab replaces its own instead of piling them up.
const listeners = new Map<string, () => void>();
const changed = () => listeners.forEach((fn) => fn());

export const videoStatus = () => ({
  startedAt: current?.recording.startedAt ?? null,
  sessionId: current?.sessionId ?? null,
  note,
  voice: current?.sound.voice ?? false,
  tabSound: current?.sound.tabSound ?? false,
});
// How loud the voice is right now, 0–1 (0 when it isn't recorded).
export const voiceLevel = () => current?.sound.level() ?? 0;
export const onVideoChange = (key: string, fn: () => void) => void listeners.set(key, fn);
export function setVideoNote(next: VideoNote | null): void {
  note = next;
  changed();
}

function noteFor(reason: StopReason, detail?: string): VideoNote | null {
  if (reason === "sharing-stopped") return { kind: "warn", text: "Screen sharing was stopped, so the video stopped. Record again to add more." };
  if (reason === "limit") return { kind: "warn", text: `The video reached its size limit (${Math.round(MAX_RECORDING_BYTES / 1_000_000)} MB) and stopped. Record again to add more.` };
  if (reason === "error") return { kind: "bad", text: `The video stopped: ${detail ?? "an error"}. What was saved is kept.` };
  return null;
}

// `sharingEndsIt`: pressing the browser's "Stop sharing" is a normal way to
// finish (a flow video), not something to warn about (a session).
// `wantVoice`: mix in the microphone (it must be allowed already: the side
// panel can't ask, see mic/mic.ts). Returns why the voice is missing, if it is.
export async function startVideo(sessionId: string, stream: MediaStream, sharingEndsIt = false, wantVoice = false): Promise<{ micError: string | null }> {
  note = null;
  let ended = false;
  let sound: Sound | null = null;
  try {
    sound = await addSound(stream, wantVoice);
    const mixed = sound;
    const release = () => {
      for (const track of stream.getTracks()) track.stop(); // the screen, and the tab's sound
      mixed.stop();
    };
    const recording = await recordSession(
      sessionId,
      mixed.stream,
      (reason, detail) => {
        ended = true;
        current = null;
        note = sharingEndsIt && reason === "sharing-stopped" ? null : noteFor(reason, detail);
        changed();
      },
      release
    );
    if (!ended) current = { recording, sessionId, sound: mixed };
  } catch (e) {
    for (const track of stream.getTracks()) track.stop();
    sound?.stop();
    note = { kind: "bad", text: `Couldn't start the video: ${e instanceof Error ? e.message : "an error"}.` };
  }
  changed();
  return { micError: sound?.micError ?? null };
}

// From a click: ask what to record, then record it.
export async function chooseAndRecord(sessionId: string): Promise<void> {
  const picked = await pickScreen();
  if (!picked.ok) return setVideoNote({ kind: "warn", text: picked.error });
  await startVideo(sessionId, picked.stream);
}

// Stops and waits until everything is saved.
export async function stopVideo(): Promise<void> {
  await current?.recording.stop();
}
