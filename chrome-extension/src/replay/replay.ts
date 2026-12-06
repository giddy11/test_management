// src/replay/replay.ts
// replay.html: plays a session replay, with what happened alongside (steps,
// console errors, failed requests) — click one to jump to that moment.
//   #capture=<id>   a capture not yet sent (previewing before attaching)
//   #url=<address>  a session-replay.zip attached to a bug
import Player from "rrweb-player";
import "rrweb-player/dist/style.css";
import type { eventWithTime } from "@rrweb/types";
import { getCapture } from "../shared/captureStore";
import { $, clear, h } from "../shared/dom";
import type { PageLog } from "../shared/types";
import { readZipEntry } from "../shared/zip";

interface Moment {
  t: number;
  kind: "step" | "error" | "request";
  text: string;
}

void main();

async function main(): Promise<void> {
  const params = new URLSearchParams(location.hash.slice(1));
  const box = $("#player");
  try {
    const { events, log, title } = await load(params);
    $("#title").textContent = title;
    if (events.length < 2) throw new Error("This replay is empty.");
    play(box, events, log);
  } catch (e) {
    clear(box, h("div", { class: "notice bad" }, e instanceof Error ? e.message : String(e)));
  }
}

async function load(params: URLSearchParams): Promise<{ events: eventWithTime[]; log: PageLog | null; title: string }> {
  const captureId = params.get("capture");
  if (captureId) {
    const c = await getCapture(captureId);
    if (!c?.replay) throw new Error("This capture has no replay (or it has expired).");
    return { events: JSON.parse(c.replay) as eventWithTime[], log: c.log, title: c.title || c.url };
  }
  const url = params.get("url");
  if (!url || !/^https:\/\//i.test(url)) throw new Error("No replay to show.");
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Couldn't download the replay (${res.status}).`);
  const buffer = await res.arrayBuffer();
  const replay = await readZipEntry(buffer, (n) => n === "session-replay.json");
  if (!replay) throw new Error("That file has no session replay in it.");
  const logBytes = await readZipEntry(buffer, (n) => n === "page-log.json");
  const decode = (b: Uint8Array) => new TextDecoder().decode(b);
  return {
    events: JSON.parse(decode(replay)) as eventWithTime[],
    log: logBytes ? (JSON.parse(decode(logBytes)) as PageLog) : null,
    title: params.get("title") ?? "",
  };
}

function play(box: HTMLElement, events: eventWithTime[], log: PageLog | null): void {
  clear(box);
  const start = events[0]!.timestamp;
  const end = events[events.length - 1]!.timestamp;
  const width = Math.max(480, box.clientWidth - 16);
  const player = new Player({
    target: box,
    props: { events, width, height: Math.round(width * 0.58), autoPlay: true, skipInactive: true, showController: true },
  });

  // What happened, inside the replay's time span.
  const moments: Moment[] = log
    ? [
        ...log.steps.map((s) => ({ t: s.t, kind: "step" as const, text: s.text })),
        ...log.console.filter((c) => c.level !== "warn").map((c) => ({ t: c.t, kind: "error" as const, text: c.message })),
        ...log.network.filter((n) => n.status === 0 || n.status >= 400).map((n) => ({ t: n.t, kind: "request" as const, text: `${n.method} ${n.url.replace(/^https?:\/\/[^/]+/, "")} → ${n.status || "no response"}${n.response ? ` · ${n.response.slice(0, 140)}${n.response.length > 140 ? "…" : ""}` : ""}` })),
      ]
        .filter((m) => m.t >= start - 1000 && m.t <= end + 1000)
        .sort((a, b) => a.t - b.t)
    : [];

  const list = $("#events");
  const rows = moments.map((m) =>
    h(
      "button",
      { class: `ev ${m.kind}`, onclick: () => player.goto(Math.max(0, m.t - start - 1500), true), title: "Jump here" },
      h("span", { class: "t" }, clock(m.t - start)),
      h("span", {}, m.kind === "error" ? `⚠ ${m.text}` : m.kind === "request" ? `✗ ${m.text}` : m.text)
    )
  );
  clear(list, h("h2", {}, "What happened"), rows.length ? rows : h("p", { class: "muted small", style: "padding:12px" }, "No steps or errors were recorded in this stretch."));

  player.addEventListener("ui-update-current-time", (p) => {
    const offset = (p as { payload: number }).payload;
    let current = -1;
    moments.forEach((m, i) => {
      if (m.t - start <= offset) current = i;
    });
    rows.forEach((r, i) => r.classList.toggle("now", i === current));
  });
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
