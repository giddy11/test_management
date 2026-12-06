// src/shared/screenRecord.ts
// Lightweight screen-video recorder for customers reporting a problem or
// replying to a ticket in the extension: records a browser tab or window (with
// optional microphone voice and tab sound), caps size at 24 MB so it fits the
// ticket attachment limit, fixes the WebM duration header so it can be scrubbed
// in the player, and hands back a ready-to-attach File.
import { clear, h } from "./dom";
import { withDuration } from "./webm";
import { type Sound, addSound } from "../sidepanel/sound";

const MAX_MB = 24;
const MAX_BYTES = MAX_MB * 1_000_000;
const BITS_PER_SECOND = 850_000;
const AUDIO_BITS_PER_SECOND = 64_000;
const MIME_TYPES = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
const MIME_TYPES_WITH_SOUND = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s) % 60).padStart(2, "0")}`;
const megabytes = (b: number) => (b < 1_000_000 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1_000_000).toFixed(1)} MB`);

export interface ScreenRecordBox {
  element: HTMLElement;
  file(): File | null;
  isRecording(): boolean;
  stopAndCleanup(): void;
}

export function createScreenRecordBox(opts: { onChange?: () => void; allowVoice?: boolean } = {}): ScreenRecordBox {
  const allowVoice = opts.allowVoice ?? true;
  const root = h("div", { class: "card soft stack small" });

  let recordedFile: File | null = null;
  let previewUrl: string | null = null;
  let recorder: MediaRecorder | null = null;
  let screenStream: MediaStream | null = null;
  let sound: Sound | null = null;
  let tick: ReturnType<typeof setInterval> | undefined;
  let wantVoice = false;
  let wantTabSound = false;
  let discarded = false;

  const stopStreams = () => {
    clearInterval(tick);
    tick = undefined;
    screenStream?.getTracks().forEach((t) => t.stop());
    screenStream = null;
    sound?.stop();
    sound = null;
  };

  const clearPreview = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
  };

  const paintIdle = (notice?: string) => {
    const voiceCheck = h("input", { type: "checkbox", checked: wantVoice });
    voiceCheck.addEventListener("change", () => (wantVoice = voiceCheck.checked));
    const tabAudioCheck = h("input", { type: "checkbox", checked: wantTabSound });
    tabAudioCheck.addEventListener("change", () => (wantTabSound = tabAudioCheck.checked));

    const recordBtn: HTMLButtonElement = h("button", { type: "button", class: "small" }, "🔴 Record screen");
    recordBtn.addEventListener("click", () => void start());

    clear(
      root,
      h(
        "div",
        { class: "row between wrap" },
        h("span", {}, h("strong", {}, "Screen recording"), h("span", { class: "muted" }, " (optional)")),
        recordBtn
      ),
      h("span", { class: "muted" }, "Record your screen while reproducing the issue so the team can watch what happens."),
      h(
        "div",
        { class: "row wrap" },
        allowVoice ? h("label", { class: "choice small" }, voiceCheck, "🎙 Record my voice") : null,
        h("label", { class: "choice small" }, tabAudioCheck, "🔊 Tab audio")
      ),
      notice ? h("div", { class: "notice warn small" }, notice) : null
    );
  };

  const start = async () => {
    if (!navigator.mediaDevices?.getDisplayMedia || typeof MediaRecorder === "undefined") {
      paintIdle("Your browser doesn't support screen recording here.");
      return;
    }
    let screen: MediaStream;
    try {
      screen = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 12, max: 15 }, width: { max: 1600 }, height: { max: 900 } },
        audio: wantTabSound,
      });
    } catch (e) {
      const name = (e as { name?: string })?.name;
      if (name !== "NotAllowedError" && name !== "AbortError") {
        paintIdle("Couldn't start screen recording.");
      }
      return;
    }

    const mixed = await addSound(screen, allowVoice && wantVoice);
    screenStream = screen;
    sound = mixed;

    const withAudio = mixed.stream.getAudioTracks().length > 0;
    const mime = (withAudio ? MIME_TYPES_WITH_SOUND : MIME_TYPES).find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
    const rec = new MediaRecorder(mixed.stream, {
      ...(mime ? { mimeType: mime } : {}),
      videoBitsPerSecond: BITS_PER_SECOND,
      ...(withAudio ? { audioBitsPerSecond: AUDIO_BITS_PER_SECOND } : {}),
    });
    recorder = rec;
    discarded = false;

    const chunks: Blob[] = [];
    let bytes = 0;
    const startedAt = Date.now();
    let hitLimit = false;

    rec.ondataavailable = (e) => {
      if (!e.data.size) return;
      chunks.push(e.data);
      bytes += e.data.size;
      if (bytes >= MAX_BYTES && rec.state === "recording") {
        hitLimit = true;
        rec.stop();
      }
    };

    rec.onstop = async () => {
      const wasDiscarded = discarded;
      const micWarning = mixed.micError;
      recorder = null;
      stopStreams();
      if (wasDiscarded) {
        paintIdle();
        return;
      }
      const ms = Math.max(500, Date.now() - startedAt);
      const raw = new Blob(chunks, { type: (mime || "video/webm").split(";")[0] || "video/webm" });
      if (!raw.size) {
        paintIdle("Nothing was recorded. Try again.");
        return;
      }
      const fixed = await withDuration(raw, ms);
      clearPreview();
      recordedFile = new File([fixed], `screen-recording-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.webm`, {
        type: "video/webm",
      });
      previewUrl = URL.createObjectURL(recordedFile);
      opts.onChange?.();
      paintReview(ms / 1000, hitLimit ? `Stopped automatically at ${MAX_MB} MB.` : micWarning ? `Recorded without microphone (${micWarning}).` : undefined);
    };

    mixed.stream.getVideoTracks().forEach((t) =>
      t.addEventListener("ended", () => {
        if (rec.state === "recording") rec.stop();
      })
    );

    rec.start(2000);
    paintRecording(startedAt, mixed.micError);
  };

  const paintRecording = (startedAt: number, micWarning: string | null) => {
    const timerEl = h("strong", { style: "color:var(--bad);font-variant-numeric:tabular-nums" }, "● 0:00");
    tick = setInterval(() => {
      timerEl.textContent = `● ${clock((Date.now() - startedAt) / 1000)}`;
    }, 500);

    const stopBtn = h(
      "button",
      {
        type: "button",
        class: "primary small",
        onclick: () => {
          if (recorder?.state === "recording") recorder.stop();
        },
      },
      "■ Stop recording"
    );
    const cancelBtn = h(
      "button",
      {
        type: "button",
        class: "link small",
        onclick: () => {
          discarded = true;
          if (recorder?.state === "recording") recorder.stop();
          else {
            stopStreams();
            paintIdle();
          }
        },
      },
      "Cancel"
    );

    clear(
      root,
      h("div", { class: "row between" }, h("span", {}, "🎬 Recording screen ", timerEl), h("div", { class: "row" }, stopBtn, cancelBtn)),
      h("span", { class: "muted" }, "Switch to your app tab, reproduce the issue, then click Stop recording (or Chrome's Stop sharing bar)."),
      micWarning ? h("div", { class: "notice warn small" }, `Recording without voice: ${micWarning}.`) : null
    );
  };

  const paintReview = (seconds: number, note?: string) => {
    if (!recordedFile || !previewUrl) return paintIdle();
    const video = h("video", {
      src: previewUrl,
      controls: true,
      preload: "metadata",
      style: "width:100%;max-height:180px;background:#000;border-radius:6px",
    });
    const redoBtn = h(
      "button",
      {
        type: "button",
        class: "small",
        onclick: () => {
          recordedFile = null;
          clearPreview();
          opts.onChange?.();
          void start();
        },
      },
      "↺ Record again"
    );
    const removeBtn = h(
      "button",
      {
        type: "button",
        class: "link small",
        onclick: () => {
          recordedFile = null;
          clearPreview();
          opts.onChange?.();
          paintIdle();
        },
      },
      "Remove"
    );

    clear(
      root,
      h(
        "div",
        { class: "row between" },
        h("strong", {}, `🎬 Screen recording (${clock(seconds)} · ${megabytes(recordedFile.size)})`),
        h("div", { class: "row" }, redoBtn, removeBtn)
      ),
      video,
      note ? h("div", { class: "notice warn small" }, note) : null
    );
  };

  paintIdle();

  return {
    element: root,
    file: () => recordedFile,
    isRecording: () => recorder?.state === "recording",
    stopAndCleanup: () => {
      discarded = true;
      if (recorder?.state === "recording") recorder.stop();
      stopStreams();
      clearPreview();
    },
  };
}
