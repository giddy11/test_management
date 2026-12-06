// src/report/evidence.ts
// Evidence mode: a fix that didn't work. The bug has already been sent back
// (Reopened) from the side panel; this adds the retest's screenshot, log and
// replay to it, with a comment saying what's still wrong and where.
import { BROWSER } from "../shared/browser";
import { type Client, errorText } from "../shared/api";
import { deleteCapture } from "../shared/captureStore";
import { clear, h } from "../shared/dom";
import { endpoints } from "../shared/settings";
import type { Capture } from "../shared/types";
import { bugPath } from "../shared/work";
import type { Annotator } from "./annotate";
import type { AttachBlock } from "./attachments";
import { showDone } from "./done";
import { environmentLine, pageAddress } from "./logText";

export function buildEvidenceForm(right: HTMLElement, client: Client, capture: Capture, attach: AttachBlock, annotator: () => Annotator | null, onSaved: () => void): void {
  const target = capture.evidenceFor!;
  const note = h("textarea", { rows: 4, maxlength: 1800, placeholder: "What's still wrong?" });
  note.value = target.note;
  const error = h("div", { class: "notice bad hidden", role: "alert" });
  const submit = h("button", { class: "primary block" }, `Add to ${target.referenceCode}`);

  submit.addEventListener("click", async () => {
    error.classList.add("hidden");
    if (attach.recording()) {
      error.textContent = "Stop the screen recording first, so it can go with the evidence.";
      error.classList.remove("hidden");
      return;
    }
    submit.disabled = true;
    submit.textContent = "Saving…";
    const warnings: string[] = [];
    try {
      const lines = [
        `Retested: still not fixed. ${note.value.trim()}`.trim(),
        capture.url ? `Page: ${pageAddress(capture.url)}` : "",
        capture.url ? `Environment: ${environmentLine(capture)}` : "",
        `New screenshot, browser log and replay attached (ServiceDesk4u ${BROWSER} extension).`,
      ].filter(Boolean);
      await client.addBugComment(target.id, lines.join("\n"));
      const { files, skipped } = await attach.files(annotator());
      warnings.push(...skipped);
      if (files.length) {
        try {
          const up = await client.uploadBugAttachments(target.id, files);
          if (up.videoError) warnings.push(`The screen recording didn't upload: ${up.videoError}`);
        } catch (e) {
          warnings.push(`The comment was added, but the attachments didn't upload: ${errorText(e)}`);
        }
      }
      attach.stop();
      onSaved();
      await deleteCapture(capture.id).catch(() => undefined);
      const { appUrl } = await endpoints();
      showDone(right, `Evidence added to ${target.referenceCode}`, `${appUrl}${bugPath(target.projectId, target.id)}`, warnings);
    } catch (e) {
      submit.disabled = false;
      submit.textContent = `Add to ${target.referenceCode}`;
      error.textContent = errorText(e);
      error.classList.remove("hidden");
    }
  });

  clear(
    right,
    h("div", { class: "guide-ctx small" }, h("div", { class: "muted" }, `Sent back as not fixed: ${target.referenceCode}`), h("strong", {}, target.title)),
    h("p", { class: "small muted" }, "Mark up the screenshot to show what's still wrong. It's added to the bug with the browser log and the replay, so whoever fixes it next can see it for themselves."),
    h("label", { class: "field" }, "What's still wrong", note),
    attach.element,
    error,
    submit
  );
  note.focus();
}
