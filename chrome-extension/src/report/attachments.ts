// src/report/attachments.ts
// The "Attach" block of the report page: the marked-up screenshot, the
// browser log and the session replay, each with a tick box and a way to see
// exactly what will be sent first.
import { h, openTab } from "../shared/dom";
import type { Capture } from "../shared/types";
import { createZip } from "../shared/zip";
import type { Annotator } from "./annotate";
import { hasLog, logCounts, logText } from "./logText";

const MAX_UPLOAD = 9_500_000; // the server takes 10 MB a file

export interface AttachBlock {
  element: HTMLElement;
  // Files to upload, plus anything that had to be left out and why.
  files(annotator: Annotator | null): Promise<{ files: { name: string; blob: Blob }[]; skipped: string[] }>;
  setHasScreenshot(has: boolean): void;
  wantsScreenshot(): boolean;
}

export function attachBlock(capture: Capture, onChange: () => void): AttachBlock {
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
          h("details", {}, h("summary", { class: "small" }, "See exactly what's in it"), h("pre", { class: "log" }, logText(capture)))
        )
      )
    : h(
        "div",
        { class: "muted small" },
        capture.recording ? "Nothing was recorded on this page yet." : "No browser log: recording is off for this site. Turn it on from the toolbar icon to attach console errors, failed requests and a replay next time."
      );

  const replayRow = capture.replay
    ? h(
        "label",
        {},
        includeReplay,
        h(
          "span",
          { class: "grow" },
          `Session replay: the last ${capture.replayInfo?.seconds ?? "?"} seconds`,
          " · ",
          h("a", { onclick: (e: Event) => (e.preventDefault(), openTab(chrome.runtime.getURL(`replay.html#capture=${capture.id}`))) }, "▶ Watch it first"),
          h("div", { class: "muted small" }, "What was on screen and what you did, so a developer can watch the bug happen. What was typed in fields is hidden.")
        )
      )
    : capture.recording
      ? h("div", { class: "muted small" }, "No replay for this page: reload it once after turning recording on (or turn replays on in Settings).")
      : null;

  return {
    element: h("div", { class: "attach" }, h("strong", { class: "small" }, "Attach"), shotRow, logRow, replayRow),
    setHasScreenshot: (has) => shotRow.classList.toggle("hidden", !has),
    wantsScreenshot: () => includeShot.checked && !shotRow.classList.contains("hidden"),
    async files(annotator) {
      const files: { name: string; blob: Blob }[] = [];
      const skipped: string[] = [];
      if (annotator && includeShot.checked && !shotRow.classList.contains("hidden")) files.push({ name: capture.fullPage ? "screenshot-full-page.png" : "screenshot.png", blob: await screenshotFile(annotator) });
      if (includeLog.checked && hasLog(capture)) files.push({ name: "browser-log.txt", blob: new Blob([logText(capture)], { type: "text/plain" }) });
      if (includeReplay.checked && capture.replay) {
        const zip = await replayZip(capture);
        if (zip) files.push({ name: "session-replay.zip", blob: zip });
        else skipped.push("The session replay was too large to attach, even trimmed to its last 30 seconds.");
      }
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

// The replay and the page log, zipped. Too big: keep only the last segment
// (rrweb starts each one with a Meta event, type 4, and a full snapshot).
async function replayZip(capture: Capture): Promise<Blob | null> {
  const log = new TextEncoder().encode(JSON.stringify(capture.log));
  const build = (json: string) => createZip([{ name: "session-replay.json", data: new TextEncoder().encode(json) }, { name: "page-log.json", data: log }]);
  let zip = await build(capture.replay!);
  if (zip.size < MAX_UPLOAD) return zip;
  const events = JSON.parse(capture.replay!) as { type: number }[];
  let lastMeta = -1;
  events.forEach((e, i) => {
    if (e.type === 4) lastMeta = i;
  });
  if (lastMeta <= 0) return null;
  zip = await build(JSON.stringify(events.slice(lastMeta)));
  return zip.size < MAX_UPLOAD ? zip : null;
}
