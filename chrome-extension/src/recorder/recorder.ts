// src/recorder/recorder.ts
// recorder.html#<draft id>: the tab that records a flow video. The side panel's
// "Record a flow video" card opens it next to the tester's app. Recording here,
// not in the panel, means it goes on when the panel is closed, and this tab
// (an ordinary page) can also ask for the microphone, which the panel can't.
//   1. "Choose what to record" (the browser's picker needs a click on this page)
//   2. after the choice, the tester is taken back to their app; this tab records
//   3. Stop here, in the side panel, or in the browser's "Stop sharing" bar;
//      then the side panel shows the video to watch back and save
// It talks to the panel through the shared draft (shared/flowVideoDraft.ts).
// With "Write a transcript as I talk" ticked, this tab also writes down what is said
// (shared/speechTranscript.ts) and hands the text over in the draft when it stops.
import { BROWSER } from "../shared/browser";
import { $, clear, h } from "../shared/dom";
import { type FlowVideoDraft, getDraft, onDraftChange, updateDraft } from "../shared/flowVideoDraft";
import { type Transcriber, type TranscriptState, startTranscribing } from "../shared/speechTranscript";
import { onVideoChange, pickScreen, startVideo, stopVideo, videoStatus, voiceLevel } from "../sidepanel/video";

const main = $("#main");
const id = decodeURIComponent(location.hash.slice(1));
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds) % 60).padStart(2, "0")}`;

let recording = false;
let tick: ReturnType<typeof setInterval> | undefined;
// The transcript being written while recording, and the box that shows how it is going.
let transcriber: Transcriber | null = null;
let live: TranscriptState | null = null;
let liveBox: HTMLElement | null = null;

// What the transcriber has so far: how many lines, and the latest words.
function drawLive(): void {
  if (!liveBox?.isConnected) return;
  const lines = live?.lines ?? [];
  const count = `${lines.length} ${lines.length === 1 ? "line" : "lines"}`;
  const latest = live?.interim || (lines.length ? lines[lines.length - 1]!.replace(/^\[[\d:]+\]\s*/, "") : "Listening…");
  liveBox.replaceChildren(
    h("strong", {}, live?.problem ? `✍ Transcript · ${count} so far` : `✍ Writing a transcript · ${count}`),
    live?.problem
      ? h("div", { class: "muted" }, live.problem)
      : h("div", { class: "muted", style: "white-space:nowrap;overflow:hidden;text-overflow:ellipsis" }, latest)
  );
}

const closeThisTab = async () => {
  const me = await chrome.tabs.getCurrent();
  if (me?.id !== undefined) await chrome.tabs.remove(me.id).catch(() => window.close());
  else window.close();
};
const backToApp = async (d: FlowVideoDraft | null) => {
  if (d?.appTabId !== undefined) await chrome.tabs.update(d.appTabId, { active: true }).catch(() => undefined);
};

// Closing this tab while it records stops the recording: ask first.
window.addEventListener("beforeunload", (e) => {
  if (!recording) return;
  e.preventDefault();
  e.returnValue = "";
});

function paintGone(): void {
  document.title = "Record a flow video · ServiceDesk4u";
  clear(
    main,
    h("div", { class: "big" }, "🎬"),
    h("strong", {}, "There's nothing to record here."),
    h("p", { class: "muted", style: "margin:0" }, "Start a flow video from the side panel: Explore → Record a flow video."),
    h("button", { onclick: () => void closeThisTab() }, "Close this tab")
  );
}

function paintReady(d: FlowVideoDraft): void {
  const status = h("div");
  const button: HTMLButtonElement = h("button", { class: "primary huge" }, "🔴 Choose what to record");
  button.addEventListener("click", async () => {
    clear(status);
    // Straight from the click: the browser shows its picker only then.
    const picked = await pickScreen(d.wantTabSound, "browser");
    if (!picked.ok) return void status.append(h("div", { class: "notice warn" }, picked.error));
    button.disabled = true;
    button.textContent = "Starting…";
    // The voice: the browser asks for the microphone here the first time.
    const { micError } = await startVideo(d.id, picked.stream, true, d.wantVoice);
    const now = videoStatus();
    if (now.startedAt === null) {
      button.disabled = false;
      button.textContent = "🔴 Choose what to record";
      return void status.append(h("div", { class: "notice bad" }, now.note?.text ?? "The recording couldn't start."));
    }
    recording = true;
    const soundNote = micError
      ? `Recording without your voice: ${micError}. To add it, allow the microphone for the extension (the icon in the address bar) and record again.`
      : d.wantTabSound && !now.tabSound
        ? "Recording without the tab's sound: tick “Share tab audio” in the picker next time."
        : undefined;
    // The transcript starts with the recording, so its times match the video's. It
    // hears the microphone, so without the voice there is nothing to write down.
    let transcriptNote: string | undefined;
    live = null;
    if (d.wantTranscript) {
      if (!now.voice) transcriptNote = "No transcript is being written without your voice.";
      else {
        transcriber = startTranscribing({
          startedAt: now.startedAt,
          onUpdate: (state) => {
            live = state;
            drawLive();
          },
        });
        if (!transcriber) transcriptNote = `No transcript is being written: ${BROWSER} couldn't start speech recognition. You can type one in before saving.`;
      }
    }
    const note = [soundNote, transcriptNote].filter(Boolean).join(" ") || undefined;
    const next = await updateDraft(d.id, {
      state: "recording",
      startedAt: now.startedAt,
      voice: now.voice,
      tabSound: now.tabSound,
      transcribing: Boolean(transcriber),
      note,
      stopRequested: false,
    });
    paintRecording(next ?? d, now.startedAt, note);
    await backToApp(next ?? d); // to the app, to do the steps
  });
  clear(
    main,
    h("div", { class: "big" }, "🎬"),
    h("strong", { style: "font-size:18px" }, d.title),
    h(
      "ol",
      {},
      h("li", {}, `Press the button below. ${BROWSER} asks what to share: choose the “Tab” option and pick your app's tab${d.wantTabSound ? ", with “Share tab audio” ticked" : ""}.`),
      d.wantVoice ? h("li", {}, `${BROWSER} then asks to use your microphone the first time. Choose Allow, so your voice is recorded.`) : null,
      h("li", {}, "You're taken back to your app. Do the steps there; you can close the side panel."),
      h("li", {}, "When you're done, press Stop in the side panel, in this tab, or in the browser's “Stop sharing” bar.")
    ),
    button,
    status,
    h("p", { class: "muted small", style: "margin:0" }, "Keep this tab open while you record: it's what records.")
  );
}

function paintRecording(d: FlowVideoDraft, startedAt: number, note?: string): void {
  document.title = "🔴 Recording · ServiceDesk4u";
  clearInterval(tick);
  const time = h("div", { class: "clock" }, h("span", { class: "dot" }), clock((Date.now() - startedAt) / 1000));
  tick = setInterval(() => {
    time.lastChild!.textContent = clock((Date.now() - startedAt) / 1000);
  }, 1000);
  const level = h("span");
  const draw = () => {
    if (!level.isConnected) return;
    level.style.width = `${Math.round(voiceLevel() * 100)}%`;
    requestAnimationFrame(draw);
  };
  liveBox = transcriber ? h("div", { class: "notice info" }) : null;
  const stop: HTMLButtonElement = h("button", { class: "primary huge" }, "■ Stop recording");
  stop.addEventListener("click", () => {
    stop.disabled = true;
    stop.textContent = "Saving…";
    void stopVideo();
  });
  clear(
    main,
    time,
    h("strong", {}, d.title),
    d.voice
      ? h("div", { class: "row", style: "gap:8px;align-items:center" }, "🎙 Your voice", h("div", { class: "meter" }, level))
      : h("div", { class: "muted" }, d.tabSound ? "🔊 Recording the tab's sound" : "🔇 No sound is being recorded"),
    liveBox,
    note ? h("div", { class: "notice warn" }, note) : null,
    h("p", { class: "muted", style: "margin:0" }, "Go back to your app and do the steps. You can close the side panel; this tab keeps recording."),
    stop,
    h("button", { class: "link small", onclick: () => void backToApp(d) }, "Go back to my app")
  );
  if (d.voice) requestAnimationFrame(draw);
  drawLive();
}

function paintDone(d: FlowVideoDraft, seconds: number): void {
  document.title = "Recorded · ServiceDesk4u";
  clearInterval(tick);
  clear(
    main,
    h("div", { class: "big" }, "✅"),
    h("strong", { style: "font-size:18px" }, `Recorded (${clock(seconds)})`),
    h("p", { class: "muted", style: "margin:0" }, "Watch it back and save it to the project in the side panel."),
    h(
      "button",
      {
        class: "primary huge",
        onclick: async () => {
          // Straight from the click: opening the side panel needs it.
          if (d.windowId !== undefined) void chrome.sidePanel.open({ windowId: d.windowId }).catch(() => undefined);
          await backToApp(d);
          await closeThisTab();
        },
      },
      "Open the side panel to save it"
    )
  );
}

// When the recording stops, whatever stopped it.
onVideoChange("recorder", () => {
  if (!recording || videoStatus().startedAt !== null) return;
  recording = false;
  void (async () => {
    const d = await getDraft();
    const startedAt = d?.startedAt ?? Date.now();
    const seconds = (Date.now() - startedAt) / 1000;
    const stoppedInPanel = Boolean(d?.stopRequested);
    // The transcript: the last words are waited for a moment, then it goes in the draft
    // for the panel to show (and to be fixed before saving).
    const spoken = transcriber ? await transcriber.finish() : null;
    transcriber = null;
    const next = await updateDraft(id, {
      state: "done",
      note: videoStatus().note?.text ?? d?.note,
      ...(spoken ? { transcribing: false, transcript: spoken.text, transcriptNote: spoken.problem ?? undefined } : {}),
    });
    if (!next) return paintGone();
    if (stoppedInPanel) {
      // The panel is open and shows the video: this tab has done its job.
      await backToApp(next);
      await closeThisTab();
      return;
    }
    paintDone(next, seconds);
  })();
});

// Stop pressed in the side panel; or the draft thrown away there.
onDraftChange((d) => {
  if (!recording) return;
  if (!d || d.id !== id) {
    transcriber?.abort();
    transcriber = null;
    return void stopVideo();
  }
  if (d.stopRequested) void stopVideo();
});

void (async () => {
  const d = await getDraft();
  if (!d || d.id !== id || d.state === "done") return paintGone();
  // A reload while recording lost the recording (it lived in this page).
  if (d.state === "recording") {
    await updateDraft(id, { state: "done" });
    return paintGone();
  }
  paintReady(d);
})();
