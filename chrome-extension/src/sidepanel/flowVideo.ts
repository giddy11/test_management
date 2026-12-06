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
import { type Client, MAX_FLOW_VIDEO_MB, errorText } from "../shared/api";
import { clear, h, openTab } from "../shared/dom";
import { type FlowVideoDraft, getDraft, onDraftChange, recorderOpen, setDraft, updateDraft } from "../shared/flowVideoDraft";
import { endpoints } from "../shared/settings";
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
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds) % 60).padStart(2, "0")}`;
const megabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1_000_000))} MB`;

// Kept outside the card, which is rebuilt when the panel redraws.
let saved: Saved | null = null;
let startTitle = "";
let wantVoice = true;
let wantTabSound = false;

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

    const button: HTMLButtonElement = h("button", { class: "primary block" }, "🔴 Start recording");
    button.addEventListener("click", async () => {
      clear(status);
      if (!title.value.trim()) {
        title.focus();
        return void status.append(h("div", { class: "notice warn" }, "First say what the video will show."));
      }
      button.disabled = true;
      const tab = await activeTab();
      const draft: Draft = {
        id: `${ID_PREFIX}${crypto.randomUUID()}`,
        title: title.value.trim(),
        projectId,
        pageUrl: /^https?:/.test(tab?.url ?? "") ? tab!.url!.slice(0, 500) : undefined,
        wantVoice: voice.checked,
        wantTabSound: tabSound.checked,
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
    const update = () => (time.textContent = clock((Date.now() - startedAt) / 1000));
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
