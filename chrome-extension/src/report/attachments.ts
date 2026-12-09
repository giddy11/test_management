// src/report/attachments.ts
// The "Attach" block of the report page: the marked-up screenshot, the
// browser log and the session replay, each with a tick box and a way to see
// exactly what will be sent first.
import { h, openTab } from "../shared/dom";
import { duration } from "../shared/duration";
import { createScreenRecordBox } from "../shared/screenRecord";
import type { Capture } from "../shared/types";
import { createZip } from "../shared/zip";
import type { Annotator } from "./annotate";
import { recordEverySiteButton } from "../shared/recordEverywhere";
import { hasLog, logCounts, logText } from "./logText";
import { mapCaptureFrames } from "../shared/frameResolver";

const MAX_UPLOAD = 9_500_000; // the server takes 10 MB a file

export interface AttachBlock {
  element: HTMLElement;
  // Files to upload, plus anything that had to be left out and why.
  files(annotator: Annotator | null): Promise<{ files: { name: string; blob: Blob }[]; skipped: string[] }>;
  setHasScreenshot(has: boolean): void;
  wantsScreenshot(): boolean;
  // A screen recording is in progress (it has to be stopped before sending).
  recording(): boolean;
  // Stops a recording and releases the camera/screen. Call once sent.
  stop(): void;
}

export { replayZip };

export function attachBlock(capture: Capture, onChange: () => void): AttachBlock {
  // An optional screen recording (with your voice, if you like) of the problem
  // happening: the team watches it instead of guessing.
  const video = createScreenRecordBox({ onChange });
  const includeShot = h("input", { type: "checkbox", checked: true, onchange: onChange });
  const includeLog = h("input", { type: "checkbox", checked: hasLog(capture), onchange: onChange });
  const includeReplay = h("input", { type: "checkbox", checked: Boolean(capture.replay), onchange: onChange });
  const counts = logCounts(capture);
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

  const shotRow = h(
    "label",
    {},
    includeShot,
    h("span", {}, capture.fullPage ? "Full-page screenshot, with your markings" : "Screenshot, with your markings", h("div", { class: "muted small" }, "Leave it out if it shows anything private you haven't hidden."))
  );

  const logRow = hasLog(capture)
    ? h(
        "label",
        {},
        includeLog,
        h(
          "span",
          { class: "grow" },
          `Browser log: ${plural(counts.errors, "error")}, ${plural(counts.failedRequests, "failed request")}, ${plural(counts.steps, "step")}`,
          h("details", {}, h("summary", { class: "small" }, "See exactly what's in it"), h("pre", { class: "log" }, logText(capture))),
          capture.logFoundLater
            ? h(
                "div",
                { class: "stack small", style: "margin-top:4px" },
                h("span", { class: "muted" }, "Found on the page when you reported it. Recording was off, so console errors weren't caught this time."),
                recordEverySiteButton({ tabId: capture.tabId ?? undefined, label: "Catch errors on every site from now on" })
              )
            : null
        )
      )
    : capture.recording
      ? h("div", { class: "muted small" }, "Nothing went wrong in the browser log on this page: no console errors or failed requests.")
      : h(
          "div",
          { class: "stack small" },
          h("span", { class: "muted" }, "No failed requests found on this page. Recording is off here, so console errors can't be caught."),
          recordEverySiteButton({ tabId: capture.tabId ?? undefined, label: "Catch errors on every site from now on" })
        );

  const replayRow = capture.replay
    ? h(
        "label",
        {},
        includeReplay,
        h(
          "span",
          { class: "grow" },
          `Session replay: ${capture.replayInfo ? duration(capture.replayInfo.seconds) : "?"}`,
          " · ",
          h("a", { onclick: (e: Event) => (e.preventDefault(), openTab(chrome.runtime.getURL(`replay.html#capture=${capture.id}`))) }, "▶ Watch it first"),
          h("div", { class: "muted small" }, "What was on screen and what you did since recording was turned on (the last 30 minutes at most), so a developer can watch the bug happen. What was typed in fields is hidden.")
        )
      )
    : capture.recording
      ? h("div", { class: "muted small" }, "No replay for this page yet: it fills in as you use the page after recording is on (and replays need to be on in Settings).")
      : null;

  return {
    element: h("div", { class: "attach" }, h("strong", { class: "small" }, "Attach"), shotRow, logRow, replayRow, video.element),
    recording: () => video.isRecording(),
    stop: () => video.stopAndCleanup(),
    setHasScreenshot: (has) => shotRow.classList.toggle("hidden", !has),
    wantsScreenshot: () => includeShot.checked && !shotRow.classList.contains("hidden"),
    async files(annotator) {
      const files: { name: string; blob: Blob }[] = [];
      const skipped: string[] = [];
      if (annotator && includeShot.checked && !shotRow.classList.contains("hidden")) files.push({ name: capture.fullPage ? "screenshot-full-page.png" : "screenshot.png", blob: await screenshotFile(annotator) });
      // Console errors' frames with their original file:line, when the site's source maps allow.
      if (includeLog.checked && hasLog(capture)) await mapCaptureFrames(capture);
      if (includeLog.checked && hasLog(capture)) files.push({ name: "browser-log.txt", blob: new Blob([logText(capture)], { type: "text/plain" }) });
      if (includeReplay.checked && capture.replay) {
        const packed = await replayZip(capture);
        if (packed) {
          files.push({ name: "session-replay.zip", blob: packed.zip });
          if (packed.keptSeconds !== null) skipped.push(`The session replay was longer than the upload limit allows, so it was trimmed to its last ${duration(packed.keptSeconds)}.`);
        } else skipped.push("The session replay was too large to attach, even trimmed to its last stretch.");
      }
      const recorded = video.file();
      if (recorded) files.push({ name: recorded.name, blob: recorded });
      return { files, skipped };
    },
  };
}

// PNG unless that's over the upload limit; then a high-quality JPEG.
async function screenshotFile(a: Annotator): Promise<Blob> {
  const png = await a.toBlob("image/png");
  if (png.size < MAX_UPLOAD) return png;
  for (const q of [0.9, 0.8, 0.65]) {
    const jpeg = await a.toBlob("image/jpeg", q);
    if (jpeg.size < MAX_UPLOAD) return jpeg;
  }
  return a.toBlob("image/jpeg", 0.6, 2400);
}

// The replay and the page log, zipped. Too big for the upload limit: keep as
// many of the newest segments as fit (rrweb starts each with a Meta event,
// type 4, and a full snapshot, so any run of them still plays). keptSeconds is
// set when the replay had to be cut.
async function replayZip(capture: Capture): Promise<{ zip: Blob; keptSeconds: number | null } | null> {
  const log = new TextEncoder().encode(JSON.stringify(capture.log));
  const build = (json: string) => createZip([{ name: "session-replay.json", data: new TextEncoder().encode(json) }, { name: "page-log.json", data: log }]);
  const whole = await build(capture.replay!);
  if (whole.size < MAX_UPLOAD) return { zip: whole, keptSeconds: null };

  const events = JSON.parse(capture.replay!) as { type: number; timestamp: number }[];
  const starts = events.flatMap((e, i) => (e.type === 4 ? [i] : []));
  // The most segments, counted from the newest, that still zip under the limit.
  let best: { zip: Blob; from: number } | null = null;
  let lo = 1;
  let hi = starts.length - 1;
  while (lo <= hi) {
    const keep = Math.ceil((lo + hi) / 2);
    const from = starts[starts.length - keep]!;
    const zip = await build(JSON.stringify(events.slice(from)));
    if (zip.size < MAX_UPLOAD) {
      best = { zip, from };
      lo = keep + 1;
    } else hi = keep - 1;
  }
  if (!best) return null;
  return { zip: best.zip, keptSeconds: (events[events.length - 1]!.timestamp - events[best.from]!.timestamp) / 1000 };
}
