// src/sidepanel/flowVideo.ts
// The "Record a flow video" card at the top of the Explore tab: the simple way
// to show the team how something is done. Three steps, all in this card:
//   1. say what it shows and pick the project, press Start
//   2. do it on the page while the screen is recorded, press Stop
//   3. watch it back, then Save to project (or record again, or throw it away)
// Saved videos go to the project's "Flow Videos" tab in the web app.
//
// The video is saved in the browser as it's recorded (shared/videoStore.ts)
// and what's being made is remembered in chrome.storage.local, so closing the
// panel after recording doesn't lose it: step 3 is shown again next time.
import { BROWSER } from "../shared/browser";
import { type Client, MAX_FLOW_VIDEO_MB, errorText } from "../shared/api";
import { clear, h, openTab } from "../shared/dom";
import { endpoints } from "../shared/settings";
import type { Project } from "../shared/types";
import { deleteVideo, recordingSeconds, videoFile, videoMeta } from "../shared/videoStore";
import { withDuration } from "../shared/webm";
import { activeTab, confirmInline, projectPicker } from "./ui";
import { onVideoChange, pickScreen, setVideoNote, startVideo, stopVideo, videoStatus, voiceLevel } from "./video";

const DRAFT_KEY = "flowVideo:draft"; // chrome.storage.local
const ID_PREFIX = "flow-video-";

interface Draft {
  id: string; // the recording's id in the video store
  title: string;
  description?: string;
  projectId: string | null;
  pageUrl?: string;
  voice?: boolean; // what the recording has
  tabSound?: boolean;
}

// Whether the extension may use the microphone. The side panel can't ask (the
// browser refuses without a prompt there), so mic.html asks, once.
async function micState(): Promise<PermissionStatus | null> {
  try {
    return await navigator.permissions.query({ name: "microphone" as PermissionName });
  } catch {
    return null;
  }
}
const openMicPage = () => void chrome.tabs.create({ url: chrome.runtime.getURL("mic.html") });

interface Saved {
  title: string;
  projectName: string;
  link: string;
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds) % 60).padStart(2, "0")}`;
const megabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1_000_000))} MB`;

const getDraft = async () => ((await chrome.storage.local.get(DRAFT_KEY))[DRAFT_KEY] as Draft | undefined) ?? null;
const setDraft = (d: Draft | null) => (d ? chrome.storage.local.set({ [DRAFT_KEY]: d }) : chrome.storage.local.remove(DRAFT_KEY));

// Kept outside the card, which is rebuilt when the panel redraws.
let saved: Saved | null = null;
let startTitle = "";
let wantVoice = true;
let wantTabSound = false;
let startNote: string | null = null; // e.g. why the voice is missing, shown while recording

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
    const status = videoStatus();
    if (draft && status.sessionId === draft.id && status.startedAt !== null) return paintRecording(status.startedAt);
    if (draft) {
      const meta = await videoMeta(draft.id).catch(() => null);
      const rec = meta?.recordings.find((r) => r.chunks > 0);
      if (rec) return paintReview(draft, rec);
      await setDraft(null); // nothing was recorded (the picker was closed)
    }
    if (saved) return paintSaved(saved);
    paintStart();
  };
  onVideoChange("flow-video", () => void paint());

  // ── 1. Name it ────────────────────────────────────────────────────────────
  function paintStart(): void {
    const title = h("input", { type: "text", maxlength: 200, placeholder: "e.g. How to sign up for an account", value: startTitle });
    title.addEventListener("input", () => (startTitle = title.value));
    const projectBox = h("div");
    let projectId: string | null = null;
    void projectPicker(client, projectBox, (id) => (projectId = id));
    const status = h("div");

    // Sound: the voice (needs the microphone allowed once) and the tab's sound.
    const voice = h("input", { type: "checkbox", checked: wantVoice });
    const tabSound = h("input", { type: "checkbox", checked: wantTabSound });
    const micLine = h("div", { class: "muted small", style: "margin-left:24px" });
    let micAllowed = false;
    const paintMic = (state: PermissionState | null) => {
      micAllowed = state === "granted";
      if (!voice.checked) return clear(micLine, "Talk people through it as you go.");
      if (micAllowed) return clear(micLine, "✓ Microphone allowed. Talk people through it as you go.");
      clear(
        micLine,
        state === "denied" ? "The microphone is blocked for the extension. " : `${BROWSER} needs your OK to use the microphone, once. `,
        h("button", { class: "small", onclick: openMicPage }, "🎙 Allow the microphone")
      );
    };
    void micState().then((s) => {
      paintMic(s?.state ?? null);
      // Allowed on mic.html: this updates by itself.
      if (s) s.onchange = () => micLine.isConnected && paintMic(s.state);
    });
    voice.addEventListener("change", () => {
      wantVoice = voice.checked;
      void micState().then((s) => paintMic(s?.state ?? null));
    });
    tabSound.addEventListener("change", () => (wantTabSound = tabSound.checked));

    const button: HTMLButtonElement = h("button", { class: "primary block" }, "🔴 Start recording");
    button.addEventListener("click", async () => {
      clear(status);
      setVideoNote(null);
      if (!title.value.trim()) {
        title.focus();
        return void status.append(h("div", { class: "notice warn" }, "First say what the video will show."));
      }
      if (videoStatus().startedAt !== null) return void status.append(h("div", { class: "notice warn" }, "The screen is already being recorded for your exploratory session. End it first."));
      if (voice.checked && !micAllowed) {
        return void status.append(
          h(
            "div",
            { class: "notice warn stack" },
            "To record your voice, allow the microphone first (it's once), or untick “Record my voice”.",
            h("button", { class: "small primary", onclick: openMicPage }, "🎙 Allow the microphone")
          )
        );
      }
      // The browser only shows its picker straight after a click, so it comes first.
      const picked = await pickScreen(tabSound.checked);
      if (!picked.ok) return void status.append(h("div", { class: "notice warn" }, picked.error));
      const id = `${ID_PREFIX}${crypto.randomUUID()}`;
      const tab = await activeTab();
      const draft: Draft = { id, title: title.value.trim(), projectId, pageUrl: /^https?:/.test(tab?.url ?? "") ? tab!.url!.slice(0, 500) : undefined };
      await setDraft(draft);
      startTitle = "";
      saved = null;
      const { micError } = await startVideo(id, picked.stream, true, voice.checked);
      const now = videoStatus();
      startNote = micError
        ? `Recording without your voice: ${micError}.`
        : tabSound.checked && !now.tabSound
          ? "Recording without the tab's sound: tick “Share tab audio” in the picker next time."
          : null;
      await setDraft({ ...draft, voice: now.voice, tabSound: now.tabSound });
      void paint();
    });
    clear(
      box,
      h("strong", {}, "🎬 Record a flow video"),
      h("p", { class: "muted small", style: "margin:0" }, "Show your team how something is done, like signing up or paying. Record your screen while you do it, then save it to the project. Everyone on the project can watch it in the Flow Videos tab."),
      stepsBar(1),
      h("label", { class: "field" }, "What will the video show?", title),
      projectBox,
      h("div", {}, h("label", { class: "choice small" }, voice, "🎙 Record my voice"), micLine),
      h(
        "div",
        {},
        h("label", { class: "choice small" }, tabSound, "🔊 Include the tab's sound"),
        h("div", { class: "muted small", style: "margin-left:24px" }, "For apps that play sounds. In the picker, choose a tab and tick “Share tab audio”.")
      ),
      button,
      h("div", { class: "muted small" }, `${BROWSER} asks what to record: pick the tab or window with your app. Keep this panel open while you record.`),
      status
    );
  }

  // ── 2. Record ─────────────────────────────────────────────────────────────
  function paintRecording(startedAt: number): void {
    const time = h("strong", { style: "font-variant-numeric:tabular-nums" });
    const update = () => (time.textContent = clock((Date.now() - startedAt) / 1000));
    update();
    tick = setInterval(update, 1000);
    // A level meter, so the presenter sees the microphone hears them.
    const { voice, tabSound } = videoStatus();
    const level = h("span", { style: "display:block;height:100%;width:0;background:var(--ok);border-radius:999px;transition:width 75ms" });
    const draw = () => {
      if (!level.isConnected) return;
      level.style.width = `${Math.round(voiceLevel() * 100)}%`;
      requestAnimationFrame(draw);
    };
    const soundLine = voice
      ? h("div", { class: "row small", style: "gap:6px;align-items:center" }, "🎙 Your voice", h("span", { style: "flex:1;height:6px;background:var(--border);border-radius:999px;overflow:hidden" }, level))
      : h("div", { class: "muted small" }, tabSound ? "🔊 Recording the tab's sound" : "🔇 No sound is being recorded");
    const stop: HTMLButtonElement = h("button", { class: "primary block" }, "■ Stop recording");
    stop.addEventListener("click", () => {
      stop.disabled = true;
      stop.textContent = "Saving…";
      void stopVideo(); // the repaint follows once it's saved
    });
    clear(
      box,
      h("div", { class: "row between" }, h("strong", {}, "🎬 Record a flow video"), h("span", { class: "small", style: "color:var(--bad)" }, "● REC ", time)),
      stepsBar(2),
      h("div", { class: "notice info" }, `Recording. Now do the steps on the page, at a steady pace${voice ? ", saying what you're doing" : ""}. When you're done, come back here and press Stop.`),
      soundLine,
      startNote ? h("div", { class: "notice warn" }, startNote) : null,
      stop
    );
    if (voice) requestAnimationFrame(draw);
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
    const remember = () => void setDraft({ ...draft, title: title.value, description: description.value });
    title.addEventListener("change", remember);
    description.addEventListener("change", remember);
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
          { projectId, title: title.value.trim(), description: description.value.trim() || undefined, pageUrl: draft.pageUrl, durationSeconds: Math.round(seconds) },
          f,
          `${title.value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "flow-video"}.webm`
        );
        const { appUrl } = await endpoints();
        saved = {
          title: title.value.trim(),
          projectName: projects.find((p) => p.id === projectId)?.name ?? "the project",
          link: `${appUrl}/projects/${projectId}?tab=flow-videos&video=${created.id}`,
        };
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
      projectBox,
      tooBig
        ? h("div", { class: "notice warn" }, `This video is ${megabytes(rec.bytes)}; a project takes up to ${MAX_FLOW_VIDEO_MB} MB (about 13 minutes). Record a shorter one, or download it.`)
        : h("div", { class: "muted small" }, "Everyone on the project can watch it. Check it doesn't show anything private."),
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
      h(
        "div",
        { class: "row" },
        h("button", { class: "grow", onclick: () => openTab(s.link) }, "▶ Watch it in ServiceDesk4u"),
        h(
          "button",
          {
            class: "grow primary",
            onclick: () => {
              saved = null;
              void paint();
            },
          },
          "🔴 Record another"
        )
      )
    );
  }

  void paint();
}
