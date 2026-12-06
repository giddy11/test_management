// src/mic/mic.ts
// mic.html: lets the extension use the microphone, once. The side panel can't
// show the browser's "Use your microphone?" prompt (it's refused without
// asking), but a permission given on a page of the extension holds for the
// whole extension, the side panel included. So the flow video card opens this
// tab when the voice is wanted and the microphone isn't allowed yet.
import { BROWSER } from "../shared/browser";
import { $, clear, h } from "../shared/dom";
import { micErrorText } from "../sidepanel/sound";

const main = $("#main");

async function ask(): Promise<void> {
  clear(main, h("div", { class: "big" }, "🎙"), h("strong", {}, "Allow the microphone"), h("p", { class: "muted", style: "margin:0" }, `${BROWSER} is asking above. Choose “Allow” so your voice can be recorded with your flow videos.`));
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    for (const track of stream.getTracks()) track.stop(); // only the permission was wanted
    clear(
      main,
      h("div", { class: "big" }, "✅"),
      h("strong", {}, "Done. Your voice can be recorded now."),
      h("p", { class: "muted", style: "margin:0" }, "Go back to the side panel and press Start recording. This tab closes by itself."),
      h("button", { onclick: () => window.close() }, "Close this tab")
    );
    setTimeout(() => window.close(), 2500);
  } catch (e) {
    const name = (e as { name?: string })?.name;
    const blocked = name === "NotAllowedError" || name === "SecurityError";
    clear(
      main,
      h("div", { class: "big" }, "🎙"),
      h("strong", {}, `The microphone can't be used: ${micErrorText(e)}.`),
      blocked
        ? h(
            "p",
            { class: "muted", style: "margin:0" },
            `If ${BROWSER} didn't ask, it's blocked for the extension. Click the microphone or settings icon at the right of the address bar, choose Allow, then press Try again.`
          )
        : h("p", { class: "muted", style: "margin:0" }, "Check a microphone is plugged in and not used by another app, then press Try again."),
      h("div", { class: "row" }, h("button", { class: "primary", onclick: () => void ask() }, "Try again"), h("button", { onclick: () => window.close() }, "Record without my voice"))
    );
  }
}

void ask();
