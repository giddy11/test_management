// src/create/evidence.ts
// "Show what you mean" on the feature request page: screenshots (taken from a
// tab or window through the browser's own share picker, uploaded, or pasted
// with Ctrl+V) and an optional screen recording with voice
// (shared/screenRecord.ts). Uploaded to the request once it's created
// (POST /feature-requests/:id/attachments).
import { clear, h } from "../shared/dom";
import { createScreenRecordBox } from "../shared/screenRecord";
import { blobToDataUrl, screenshotByScreenShare } from "../report/annotate";

const MAX_SHOTS = 8; // the server takes 10 files a request; leaves room for the video
const MAX_SHOT_BYTES = 9_500_000; // the server's limit is 10 MB a file

interface Shot {
  blob: Blob;
  url: string; // object URL for the thumbnail
}

export interface EvidenceBlock {
  element: HTMLElement;
  files(): { name: string; blob: Blob }[];
  recording(): boolean;
  count(): number;
  stop(): void;
}

export function evidenceBlock(onChange: () => void): EvidenceBlock {
  const shots: Shot[] = [];
  const thumbs = h("div", { class: "thumbs" });
  const status = h("div");
  const video = createScreenRecordBox({ onChange });

  const upload = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", multiple: true, class: "hidden" });
  upload.addEventListener("change", () => {
    void addFiles([...(upload.files ?? [])]);
    upload.value = "";
  });

  const take: HTMLButtonElement = h("button", { type: "button", class: "small" }, "📷 Take a screenshot");
  take.addEventListener("click", async () => {
    clear(status);
    take.disabled = true;
    try {
      const dataUrl = await screenshotByScreenShare();
      await add(await (await fetch(dataUrl)).blob());
    } catch (e) {
      // Closing the picker is not an error.
      if (!(e instanceof DOMException && e.name === "NotAllowedError")) status.append(h("div", { class: "notice bad small" }, e instanceof Error ? e.message : "Couldn't take the screenshot."));
    } finally {
      take.disabled = false;
    }
  });

  async function add(blob: Blob): Promise<void> {
    if (shots.length >= MAX_SHOTS) {
      clear(status, h("div", { class: "notice warn small" }, `Up to ${MAX_SHOTS} screenshots.`));
      return;
    }
    const fitted = blob.size > MAX_SHOT_BYTES ? await shrink(blob) : blob;
    shots.push({ blob: fitted, url: URL.createObjectURL(fitted) });
    paint();
    onChange();
  }

  async function addFiles(files: File[]): Promise<void> {
    clear(status);
    for (const f of files.filter((f) => /^image\/(png|jpeg|webp)$/.test(f.type))) await add(f);
  }

  // Ctrl+V anywhere on the page with an image on the clipboard.
  document.addEventListener("paste", (e) => {
    const images = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
    if (!images.length || !element.isConnected) return;
    e.preventDefault();
    void addFiles(images);
  });

  function paint(): void {
    clear(
      thumbs,
      shots.map((s, i) =>
        h(
          "div",
          { class: "thumb" },
          h("img", { src: s.url, alt: `Screenshot ${i + 1}` }),
          h(
            "button",
            {
              type: "button",
              class: "remove",
              title: "Remove this screenshot",
              "aria-label": `Remove screenshot ${i + 1}`,
              onclick: () => {
                URL.revokeObjectURL(s.url);
                shots.splice(i, 1);
                paint();
                onChange();
              },
            },
            "✕"
          )
        )
      )
    );
  }

  const element = h(
    "div",
    { class: "stack" },
    h(
      "div",
      { class: "card soft stack small" },
      h(
        "div",
        { class: "row between wrap" },
        h("span", {}, h("strong", {}, "Screenshots"), h("span", { class: "muted" }, " (optional)")),
        h("div", { class: "row wrap" }, take, h("button", { type: "button", class: "small", onclick: () => upload.click() }, "🖼 Upload"))
      ),
      h("span", { class: "muted" }, "Show where it would go or what you mean. Pick a tab or window, upload an image, or paste one with Ctrl+V."),
      thumbs,
      status,
      upload
    ),
    video.element
  );

  return {
    element,
    files: () => {
      const out = shots.map((s, i) => ({ name: `screenshot-${i + 1}.${s.blob.type === "image/png" ? "png" : s.blob.type === "image/webp" ? "webp" : "jpg"}`, blob: s.blob as Blob }));
      const rec = video.file();
      if (rec) out.push({ name: rec.name, blob: rec });
      return out;
    },
    recording: () => video.isRecording(),
    count: () => shots.length + (video.file() ? 1 : 0),
    stop: () => {
      video.stopAndCleanup();
      shots.forEach((s) => URL.revokeObjectURL(s.url));
    },
  };
}

// A big screenshot (a 4K screen as PNG) as a JPEG under the server's limit.
async function shrink(blob: Blob): Promise<Blob> {
  const img = new Image();
  img.src = await blobToDataUrl(blob);
  await img.decode();
  for (const [width, quality] of [[2560, 0.85], [1920, 0.8], [1440, 0.75]] as const) {
    const scale = Math.min(1, width / img.naturalWidth);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const out = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", quality));
    if (out && out.size <= MAX_SHOT_BYTES) return out;
  }
  throw new Error("That image is too big to attach. Try a smaller one.");
}
