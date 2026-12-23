// src/sidepanel/flowVideo.ts
// The "Record a flow video" card at the top of the Explore tab: the simple way
// to show the team how something is done.
//   1. say what it shows and pick the project, press Start
//   2. a recording tab opens next to the app (recorder/recorder.ts): choose
//      what to record there, do the steps, press Stop (here, there, or in the
//      browser's "Stop sharing" bar). The recording lives in that tab, so this
//      panel can be closed meanwhile.
//   3. watch it back here, then Save to project (or record again, or throw it away)
// Saved videos go to the project's "Flow Videos" tab in the web app.
//
// The video is saved in the browser as it's recorded (shared/videoStore.ts)
// and what's being made is the shared draft (shared/flowVideoDraft.ts), so
// closing the panel loses nothing: it shows where things are when reopened.
import { BROWSER } from "../shared/browser";
import { type Client, MAX_FLOW_VIDEO_MB, MAX_SHOTS_PER_UPLOAD, errorText } from "../shared/api";
import { countShots, deleteShot, deleteShots, listShots } from "../shared/clickShotStore";
import { clear, h, openTab } from "../shared/dom";
import { type FlowVideoDraft, getDraft, onDraftChange, recorderOpen, setDraft, updateDraft } from "../shared/flowVideoDraft";
import { requestScreenshotAccess } from "../shared/recordEverywhere";
import { endpoints } from "../shared/settings";
import { TRANSCRIPT_MAX, canTranscribe } from "../shared/speechTranscript";
import type { Project } from "../shared/types";
import { deleteVideo, recordingSeconds, videoFile, videoMeta } from "../shared/videoStore";
import { withDuration } from "../shared/webm";
import { activeTab, confirmInline, projectPicker } from "./ui";

const ID_PREFIX = "flow-video-";

type Draft = FlowVideoDraft;

interface Saved {
  title: string;
  projectName: string;
  link: string;
  // Click screenshots that didn't go up with the video, kept in the browser to try again.
  shots?: { videoId: string; draftId: string; left: number; error: string };
}

// Sends the click screenshots of a recording to the video that was saved, a few
// at a time. Each one that arrives is dropped from the browser, so trying again
// sends only what is left.
async function sendShots(client: Client, videoId: string, draftId: string, progress?: (sent: number, total: number) => void): Promise<{ left: number; error: string }> {
  const shots = await listShots(draftId);
  let sent = 0;
  for (let i = 0; i < shots.length; i += MAX_SHOTS_PER_UPLOAD) {
    const batch = shots.slice(i, i + MAX_SHOTS_PER_UPLOAD);
    try {
      await client.uploadFlowVideoShots(
        videoId,
        batch.map((s) => ({ blob: s.blob, atMs: s.atMs, x: s.x, y: s.y, label: s.label, pageUrl: s.pageUrl }))
      );
    } catch (e) {
      return { left: shots.length - sent, error: errorText(e) };
    }
    await Promise.all(batch.map((s) => deleteShot(s.id).catch(() => undefined)));
    sent += batch.length;
    progress?.(sent, shots.length);
  }
  return { left: 0, error: "" };
}

// What the clean-up did, in a sentence (the same wording as the web app's).
function cleanSummary(r: { changed: number; dropped: number }): string {
  if (!r.changed && !r.dropped) return "Nothing needed tidying.";
  const lines = (n: number) => `${n} ${n === 1 ? "line" : "lines"}`;
  const text = [r.changed ? `tidied ${lines(r.changed)}` : "", r.dropped ? `took out ${lines(r.dropped)} with only filler` : ""].filter(Boolean).join(" and ");
  return text.charAt(0).toUpperCase() + text.slice(1) + ".";
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds) % 60).padStart(2, "0")}`;
const megabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1_000_000))} MB`;

// Kept outside the card, which is rebuilt when the panel redraws.
let saved: Saved | null = null;
let startTitle = "";
let wantVoice = true;
let wantTabSound = false;
let wantShots = false;
let wantTranscript = false;

// One repaint at a time, whichever card is mounted; the listeners are added once.
let repaint: (() => void) | null = null;
let lastSeen = "";
let listening = false;
function listenOnce(): void {
  if (listening) return;
  listening = true;
  // Only what moves the card to another step repaints it, not the title or
  // description being typed in step 3.
  onDraftChange((d) => {
    const seen = d ? `${d.id}|${d.state}|${d.stopRequested ? 1 : 0}` : "";
    if (seen === lastSeen) return;
    lastSeen = seen;
    repaint?.();
  });
  // The recording tab closed (by the tester, or itself when done).
  chrome.tabs.onRemoved.addListener(() => repaint?.());
}

function stepsBar(at: 1 | 2 | 3): HTMLElement {
  const names = ["Name it", "Record", "Save"];
  return h(
    "div",
    { class: "row", style: "gap:4px" },
    names.map((name, i) =>
      h(
        "span",
        {
          class: "small",
          style: `flex:1;text-align:center;padding:3px 0;border-radius:999px;${i + 1 === at ? "background:var(--brand);color:var(--brand-ink);font-weight:600" : i + 1 < at ? "background:var(--ok-soft);color:var(--ok)" : "background:var(--border)"}`,
        },
        `${i + 1 < at ? "✓" : `${i + 1}.`} ${name}`
      )
    )
  );
}

export function mountFlowVideo(box: HTMLElement, client: Client): void {
  let tick: ReturnType<typeof setInterval> | undefined;
  let player: HTMLVideoElement | null = null;

  const paint = async () => {
    clearInterval(tick);
    if (player?.src) URL.revokeObjectURL(player.src);
    player = null;
    const draft = await getDraft();
    lastSeen = draft ? `${draft.id}|${draft.state}|${draft.stopRequested ? 1 : 0}` : "";
    if (draft && draft.state !== "done" && (await recorderOpen(draft))) {
      return draft.state === "recording" && draft.startedAt ? paintRecording(draft, draft.startedAt) : paintWaiting(draft);
    }
    // Start was just pressed: the recording tab is being opened and its id
    // isn't in the draft yet. Not abandoned (unless that never finished).
    if (draft && draft.state === "waiting" && draft.recorderTabId === undefined && Date.now() - (draft.createdAt ?? 0) < 15_000) {
      return paintWaiting(draft);
    }
    if (draft) {
      // Done, or its tab was closed: whatever was recorded is kept.
      const meta = await videoMeta(draft.id).catch(() => null);
      const rec = meta?.recordings.find((r) => r.chunks > 0);
      if (rec) return paintReview(draft, rec);
      await deleteShots(draft.id).catch(() => undefined);
      await setDraft(null); // nothing was recorded (the tab was closed before)
    }
    if (saved) return paintSaved(saved);
    paintStart();
  };
  repaint = () => void paint();
  listenOnce();

  // ── 1. Name it ────────────────────────────────────────────────────────────
  function paintStart(): void {
    const title = h("input", { type: "text", maxlength: 200, placeholder: "e.g. How to sign up for an account", value: startTitle });
    title.addEventListener("input", () => (startTitle = title.value));
    const projectBox = h("div");
    let projectId: string | null = null;
    void projectPicker(client, projectBox, (id) => (projectId = id));
    const status = h("div");
    const voice = h("input", { type: "checkbox", checked: wantVoice });
    const tabSound = h("input", { type: "checkbox", checked: wantTabSound });
    voice.addEventListener("change", () => (wantVoice = voice.checked));
    tabSound.addEventListener("change", () => (wantTabSound = tabSound.checked));
    const shots = h("input", { type: "checkbox", checked: wantShots });
    shots.addEventListener("change", () => (wantShots = shots.checked));
    // The transcript hears the microphone, so it needs the voice; and only some browsers can write one.
    const transcript = h("input", { type: "checkbox", checked: wantTranscript });
    const transcriptHint = h("div", { class: "muted small", style: "margin-left:24px" });
    const transcriptRow = h("div", {}, h("label", { class: "choice small" }, transcript, "📝 Write a transcript as I talk (optional)"), transcriptHint);
    const syncTranscript = () => {
      const can = canTranscribe();
      transcript.disabled = !can || !voice.checked;
      transcriptRow.style.opacity = transcript.disabled ? "0.6" : "";
      transcriptHint.textContent = !can
        ? `${BROWSER} can't write one while you record. You can still type one in before you save.`
        : !voice.checked
          ? "It needs “Record my voice”."
          : `People can read it and jump to a line. It's done by ${BROWSER}'s speech service, which is online (your voice is sent to Google or Microsoft), so it's off unless you tick this. You can fix it before saving.`;
    };
    transcript.addEventListener("change", () => (wantTranscript = transcript.checked));
    voice.addEventListener("change", syncTranscript);
    syncTranscript();

    const button: HTMLButtonElement = h("button", { class: "primary block" }, "🔴 Start recording");
    button.addEventListener("click", async () => {
      clear(status);
      if (!title.value.trim()) {
        title.focus();
        return void status.append(h("div", { class: "notice warn" }, "First say what the video will show."));
      }
      button.disabled = true;
      // Pictures of other tabs need access to all sites. Chrome only asks from a
      // click, so this comes first, before anything else is awaited.
      if (shots.checked && !(await requestScreenshotAccess())) {
        button.disabled = false;
        return void status.append(h("div", { class: "notice warn" }, `Click screenshots need access to all sites, and it wasn't given. Allow it when ${BROWSER} asks, or untick “Take a screenshot at every click”.`));
      }
      const tab = await activeTab();
      const draft: Draft = {
        id: `${ID_PREFIX}${crypto.randomUUID()}`,
        title: title.value.trim(),
        projectId,
        pageUrl: /^https?:/.test(tab?.url ?? "") ? tab!.url!.slice(0, 500) : undefined,
        wantVoice: voice.checked,
        wantTabSound: tabSound.checked,
        wantShots: shots.checked,
        wantTranscript: transcript.checked && !transcript.disabled,
        state: "waiting",
        createdAt: Date.now(),
        appTabId: tab?.id,
        windowId: tab?.windowId,
      };
      await setDraft(draft);
      try {
        // The recording tab, right next to the app.
        const recorder = await chrome.tabs.create({
          url: chrome.runtime.getURL(`recorder.html#${encodeURIComponent(draft.id)}`),
          active: true,
          ...(tab?.windowId !== undefined ? { windowId: tab.windowId } : {}),
          ...(tab?.index !== undefined ? { index: tab.index + 1 } : {}),
        });
        await updateDraft(draft.id, { recorderTabId: recorder.id });
      } catch (e) {
        await setDraft(null);
        button.disabled = false;
        return void status.append(h("div", { class: "notice bad" }, `Couldn't open the recording tab: ${e instanceof Error ? e.message : "an error"}.`));
      }
      startTitle = "";
      saved = null;
      void paint();
    });
    clear(
      box,
      h("strong", {}, "🎬 Record a flow video"),
      h("p", { class: "muted small", style: "margin:0" }, "Show your team how something is done, like signing up or paying. Record your screen while you do it, then save it to the project. Everyone on the project can watch it in the Flow Videos tab."),
      stepsBar(1),
      h("label", { class: "field" }, "What will the video show?", title),
      projectBox,
      h(
        "div",
        {},
        h("label", { class: "choice small" }, voice, "🎙 Record my voice"),
        h("div", { class: "muted small", style: "margin-left:24px" }, `Talk people through it as you go. ${BROWSER} asks for the microphone the first time.`)
      ),
      h(
        "div",
        {},
        h("label", { class: "choice small" }, tabSound, "🔊 Include the tab's sound"),
        h("div", { class: "muted small", style: "margin-left:24px" }, "For apps that play sounds. In the picker, tick “Share tab audio”.")
      ),
      transcriptRow,
      h(
        "div",
        {},
        h("label", { class: "choice small" }, shots, "📸 Take a screenshot at every click"),
        h(
          "div",
          { class: "muted small", style: "margin-left:24px" },
          "Like a step-by-step guide: each click becomes a step with a picture of the page, shown beside the video. It needs access to all sites (asked the first time). You can look through the pictures before you save."
        )
      ),
      button,
      h("div", { class: "muted small" }, "A recording tab opens next to your app. It records, so you can close this panel while you work."),
      status
    );
  }

  // ── 2. Record ─────────────────────────────────────────────────────────────
  const goToRecorder = (d: Draft) => d.recorderTabId !== undefined && void chrome.tabs.update(d.recorderTabId, { active: true }).catch(() => undefined);

  function paintWaiting(d: Draft): void {
    clear(
      box,
      h("strong", {}, "🎬 Record a flow video"),
      stepsBar(2),
      h("div", { class: "notice info" }, `In the ServiceDesk4u tab that just opened, press “Choose what to record” and pick your app's tab.`),
      h(
        "div",
        { class: "row" },
        h("button", { class: "grow primary", onclick: () => goToRecorder(d) }, "Go to the recording tab"),
        h(
          "button",
          {
            class: "link small",
            onclick: async () => {
              if (d.recorderTabId !== undefined) await chrome.tabs.remove(d.recorderTabId).catch(() => undefined);
              startTitle = d.title;
              await setDraft(null);
              void paint();
            },
          },
          "Cancel"
        )
      )
    );
  }

  function paintRecording(d: Draft, startedAt: number): void {
    const time = h("strong", { style: "font-variant-numeric:tabular-nums" });
    const shotsLine = h("div", { class: "muted small" });
    const update = () => {
      time.textContent = clock((Date.now() - startedAt) / 1000);
      if (!d.wantShots) return;
      void countShots(d.id).then(
        (n) => (shotsLine.textContent = n ? `📸 ${n} click screenshot${n === 1 ? "" : "s"} so far` : "📸 A screenshot is taken at every click"),
        () => undefined
      );
    };
    update();
    tick = setInterval(update, 1000);
    const stop: HTMLButtonElement = h("button", { class: "primary block", disabled: Boolean(d.stopRequested) }, d.stopRequested ? "Saving…" : "■ Stop recording");
    stop.addEventListener("click", () => {
      stop.disabled = true;
      stop.textContent = "Saving…";
      void updateDraft(d.id, { stopRequested: true }); // the recording tab stops, saves and closes
    });
    clear(
      box,
      h("div", { class: "row between" }, h("strong", {}, "🎬 Record a flow video"), h("span", { class: "small", style: "color:var(--bad)" }, "● REC ", time)),
      stepsBar(2),
      h(
        "div",
        { class: "notice info" },
        `Recording in its own tab. Do the steps in your app${d.voice ? ", saying what you're doing" : ""}. You can close this panel; press Stop here (or in the recording tab) when you're done.`
      ),
      h("div", { class: "muted small" }, d.voice ? "🎙 Your voice is being recorded" : d.tabSound ? "🔊 Recording the tab's sound" : "🔇 No sound is being recorded"),
      d.transcribing ? h("div", { class: "muted small" }, "📝 A transcript is being written as you talk. It shows in the recording tab.") : null,
      d.wantShots ? shotsLine : null,
      d.note ? h("div", { class: "notice warn" }, d.note) : null,
      stop,
      h("button", { class: "link small", onclick: () => goToRecorder(d) }, "Go to the recording tab")
    );
  }

  // ── 3. Save ───────────────────────────────────────────────────────────────
  function paintReview(draft: Draft, rec: NonNullable<Awaited<ReturnType<typeof videoMeta>>>["recordings"][number]): void {
    const seconds = recordingSeconds(rec);
    const tooBig = rec.bytes > MAX_FLOW_VIDEO_MB * 1_000_000;
    const file = async () => {
      const raw = await videoFile(draft.id, rec.n);
      return raw ? withDuration(raw, seconds * 1000) : null;
    };
    player = h("video", { controls: true, preload: "metadata", style: "width:100%;max-height:240px;background:#000;border-radius:6px" });
    const thePlayer = player;
    void file().then((f) => {
      if (f && player === thePlayer) thePlayer.src = URL.createObjectURL(f);
    });

    const title = h("input", { type: "text", maxlength: 200, value: draft.title });
    const description = h("textarea", { rows: 2, maxlength: 2000, placeholder: "Anything to point out (optional)", value: draft.description ?? "" });
    // The transcript: what was written while recording, to read and fix; or typed or pasted in.
    const transcript = h("textarea", {
      rows: 6,
      maxlength: TRANSCRIPT_MAX,
      placeholder: "[0:05] First I open the cart.\n[0:12] Then I press checkout.",
      value: draft.transcript ?? "",
      style: "font-size:12px;line-height:1.4",
    });
    const remember = () => void setDraft({ ...draft, title: title.value, description: description.value, transcript: transcript.value });
    title.addEventListener("change", remember);
    description.addEventListener("change", remember);
    transcript.addEventListener("change", remember);
    const projectBox = h("div");
    let projectId: string | null = null;
    let projects: Project[] = [];
    void projectPicker(client, projectBox, (id, list) => {
      projectId = id;
      projects = list;
    }).then(() => {
      // Put back the project picked in step 1.
      const select = projectBox.querySelector("select");
      if (select && draft.projectId && projects.some((p) => p.id === draft.projectId)) {
        select.value = draft.projectId;
        projectId = draft.projectId;
      }
    });

    // "Clean up with AI": the transcript tidied (filler out, punctuation in, misheard words
    // fixed), put back in the box above. Nothing is kept until Save; the original can be put back.
    const cleanStatus = h("div", { class: "stack" });
    const cleanButton: HTMLButtonElement = h("button", { class: "small" }, "✨ Clean up with AI");
    let beforeClean: string | null = null;
    cleanButton.addEventListener("click", async () => {
      clear(cleanStatus);
      if (!projectId) return void cleanStatus.append(h("div", { class: "notice warn" }, "Choose a project first."));
      const original = transcript.value;
      if (original.trim().length < 20) return void cleanStatus.append(h("div", { class: "notice warn" }, "There is too little in the transcript to clean up."));
      cleanButton.disabled = true;
      cleanButton.textContent = "Cleaning up… up to a minute";
      try {
        const result = await client.cleanFlowVideoTranscript({
          projectId,
          transcript: original,
          title: title.value.trim() || undefined,
          description: description.value.trim() || undefined,
        });
        beforeClean = original;
        transcript.value = result.transcript;
        remember();
        const undo: HTMLButtonElement = h("button", { class: "small" }, "↶ Put the original back");
        undo.addEventListener("click", () => {
          if (beforeClean !== null) transcript.value = beforeClean;
          beforeClean = null;
          remember();
          clear(cleanStatus);
        });
        clear(
          cleanStatus,
          h("div", { class: "muted small" }, `${cleanSummary(result)} Read it through, then save.`),
          result.notes.length
            ? h("div", { class: "notice warn small" }, h("strong", {}, "Worth checking"), h("ul", { style: "margin:4px 0 0;padding-left:18px" }, result.notes.map((n) => h("li", {}, n))))
            : null,
          undo
        );
      } catch (e) {
        clear(cleanStatus, h("div", { class: "notice bad" }, errorText(e)));
      } finally {
        cleanButton.disabled = false;
        cleanButton.textContent = "✨ Clean up with AI";
      }
    });
    const cleanBox = h(
      "div",
      { class: "stack" },
      h("div", { class: "row", style: "align-items:center;gap:8px" }, cleanButton, h("span", { class: "muted small" }, "Takes out “um” and repeated words, adds punctuation and fixes misheard words. The text is sent to your organisation's AI.")),
      cleanStatus
    );

    // The click screenshots, if it was recorded with them: counted, and the
    // tester can leave them out.
    const shotsBox = h("div");
    let includeShots = true;
    let shotCount = 0;
    if (draft.wantShots) {
      void listShots(draft.id).then(
        (list) => {
          shotCount = list.length;
          if (!list.length) {
            return shotsBox.replaceChildren(h("div", { class: "muted small" }, "📸 No click screenshots were taken (clicks in other tabs, in frames or too quickly after each other aren't)."));
          }
          const include = h("input", { type: "checkbox", checked: true });
          include.addEventListener("change", () => (includeShots = include.checked));
          shotsBox.replaceChildren(
            h("label", { class: "choice small" }, include, `📸 Save the ${list.length} click screenshot${list.length === 1 ? "" : "s"} with it`),
            h("div", { class: "muted small", style: "margin-left:24px" }, "Each is a step beside the video. They show what was on screen: untick this if any show something private."),
            h(
              "div",
              { class: "row", style: "gap:4px;overflow-x:auto;margin-left:24px" },
              list.slice(0, 12).map((s) => {
                const img = h("img", { alt: s.label, title: s.label, style: "height:44px;border-radius:4px;border:1px solid var(--border);flex:none" });
                img.src = URL.createObjectURL(s.blob);
                img.addEventListener("load", () => URL.revokeObjectURL(img.src), { once: true });
                return img;
              })
            )
          );
        },
        () => undefined
      );
    }

    const status = h("div");
    const save: HTMLButtonElement = h("button", { class: "primary block", disabled: tooBig }, tooBig ? "Too large to save" : "✅ Save to project");
    save.addEventListener("click", async () => {
      clear(status);
      if (!projectId) return void status.append(h("div", { class: "notice warn" }, "Choose a project."));
      if (!title.value.trim()) {
        title.focus();
        return void status.append(h("div", { class: "notice warn" }, "Give the video a title."));
      }
      save.disabled = true;
      save.textContent = `Saving ${megabytes(rec.bytes)}… keep this panel open`;
      try {
        const f = await file();
        if (!f) throw new Error("The video is no longer kept in this browser.");
        const created = await client.shareFlowVideo(
          { projectId, title: title.value.trim(), description: description.value.trim() || undefined, pageUrl: draft.pageUrl, durationSeconds: Math.round(seconds), transcript: transcript.value.trim() || undefined },
          f,
          `${title.value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "flow-video"}.webm`
        );
        const { appUrl } = await endpoints();
        saved = {
          title: title.value.trim(),
          projectName: projects.find((p) => p.id === projectId)?.name ?? "the project",
          link: `${appUrl}/projects/${projectId}?tab=flow-videos&video=${created.id}`,
        };
        // The video is saved. Now its click screenshots; if some don't go, they
        // stay in the browser and the saved card offers to send them again.
        if (draft.wantShots && shotCount) {
          if (includeShots) {
            const result = await sendShots(client, created.id, draft.id, (sent, total) => (save.textContent = `Saving the screenshots… ${sent}/${total}`));
            if (result.left) saved.shots = { videoId: created.id, draftId: draft.id, ...result };
          } else {
            await deleteShots(draft.id).catch(() => undefined);
          }
        }
        await deleteVideo(draft.id).catch(() => undefined);
        await setDraft(null);
        void paint();
      } catch (e) {
        save.disabled = false;
        save.textContent = "✅ Save to project";
        status.append(h("div", { class: "notice bad" }, errorText(e)));
      }
    });

    const download = async () => {
      const f = await file();
      if (!f) return;
      const a = h("a", { href: URL.createObjectURL(f), download: `${title.value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60) || "flow-video"}.webm` });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    };
    const throwAway = async (andRecordAgain: boolean) => {
      if (andRecordAgain) startTitle = title.value;
      await deleteShots(draft.id).catch(() => undefined);
      await deleteVideo(draft.id).catch(() => undefined);
      await setDraft(null);
      void paint();
    };

    clear(
      box,
      h(
        "div",
        { class: "row between" },
        h("strong", {}, "🎬 Record a flow video"),
        h("span", { class: "muted small" }, `${clock(seconds)} · ${megabytes(rec.bytes)}${draft.voice ? " · 🎙 with your voice" : draft.tabSound ? " · 🔊 with sound" : ""}`)
      ),
      stepsBar(3),
      h("div", { class: "muted small" }, "Watch it back. If it looks right, save it to the project."),
      player,
      h("label", { class: "field" }, "Title", title),
      h("label", { class: "field" }, "Description", description),
      h("label", { class: "field" }, "Transcript (optional)", transcript),
      h(
        "div",
        { class: "muted small" },
        draft.transcriptNote
          ? `${draft.transcriptNote} Check it, and add what is missing.`
          : draft.transcript
            ? "Written as you talked, one line for each time you spoke. Fix any words it got wrong. People can read it and jump to a line."
            : "Add what is said, one line each, starting with the time like [0:05] (or leave it empty). People can read it and jump to a line."
      ),
      cleanBox,
      projectBox,
      tooBig
        ? h("div", { class: "notice warn" }, `This video is ${megabytes(rec.bytes)}; a project takes up to ${MAX_FLOW_VIDEO_MB} MB (about 13 minutes). Record a shorter one, or download it.`)
        : h("div", { class: "muted small" }, "Everyone on the project can watch it. Check it doesn't show anything private."),
      shotsBox,
      save,
      status,
      h(
        "div",
        { class: "row between" },
        h("button", { class: "small", onclick: () => void throwAway(true) }, "↺ Record again"),
        h("button", { class: "small", onclick: () => void download() }, "⬇ Download"),
        h("button", { class: "link small", onclick: () => confirmInline(box, "Throw this video away? It can't be got back.", "Throw away", () => throwAway(false)) }, "Throw away")
      )
    );
  }

  // ── Done ──────────────────────────────────────────────────────────────────
  function paintSaved(s: Saved): void {
    clear(
      box,
      h("strong", {}, "🎬 Record a flow video"),
      h("div", { class: "notice ok" }, `✅ “${s.title}” is saved to ${s.projectName}. Your team can watch it in the project's Flow Videos tab.`),
      s.shots ? unsentShots(s, s.shots) : null,
      h(
        "div",
        { class: "row" },
        h("button", { class: "grow", onclick: () => openTab(s.link) }, "▶ Watch it in ServiceDesk4u"),
        h(
          "button",
          {
            class: "grow primary",
            onclick: () => {
              // Pictures that never went up are let go with the card.
              if (s.shots) void deleteShots(s.shots.draftId).catch(() => undefined);
              saved = null;
              void paint();
            },
          },
          "🔴 Record another"
        )
      )
    );
  }

  // The click screenshots that didn't go up with the video, with a way to send them again.
  function unsentShots(s: Saved, left: NonNullable<Saved["shots"]>): HTMLElement {
    const status = h("div");
    const retry: HTMLButtonElement = h("button", { class: "small" }, "Try the screenshots again");
    retry.addEventListener("click", async () => {
      retry.disabled = true;
      clear(status);
      const result = await sendShots(client, left.videoId, left.draftId, (sent, total) => (retry.textContent = `Sending… ${sent}/${total}`));
      if (result.left) {
        s.shots = { ...left, ...result };
        retry.disabled = false;
        retry.textContent = "Try the screenshots again";
        return void status.append(h("div", { class: "notice bad small" }, `${result.left} still didn't go: ${result.error}`));
      }
      delete s.shots;
      void paint();
    });
    return h(
      "div",
      { class: "stack" },
      h("div", { class: "notice warn" }, `The video is saved, but ${left.left} click screenshot${left.left === 1 ? "" : "s"} didn't upload: ${left.error} They're kept in this browser until you record another video.`),
      retry,
      status
    );
  }

  void paint();
}
