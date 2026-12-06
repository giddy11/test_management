// src/content/bridge.ts
// Event names shared by the page-world hook and the isolated-world recorder.
// They talk through window events: the two worlds share the DOM, not objects.
import type { ResponseBodies } from "../shared/settings";

export const REPLAY_CONFIG = "__servicedesk4u_replay_config"; // recorder → hook: start/stop, masking
export const REPLAY_HELLO = "__servicedesk4u_replay_hello"; // hook → recorder: send me the config
export const REPLAY_CHUNK = "__servicedesk4u_replay_chunk"; // hook → recorder: a batch of replay events (see ReplayChunk)
export const REPLAY_REQUEST = "__servicedesk4u_replay_request"; // recorder → hook: hand over what isn't sent yet (detail: nonce)
export const REPLAY_RESPONSE = "__servicedesk4u_replay_response"; // hook → recorder: "nonce\n" + a chunk, or just "nonce\n"

export interface ReplayConfig {
  replay: boolean;
  maskText: boolean;
  bodies: ResponseBodies;
}

// A batch of rrweb events from one segment. A segment starts with a full
// snapshot (rrweb's Meta event, then the page), so the store can drop the
// oldest segment whole and what's left still plays.
export interface ReplayChunk {
  seg: number; // the segment: the timestamp of its first event
  t0: number; // first and last event time in this batch
  t1: number;
  n: number; // how many events
  json: string; // the events, as a JSON array
}

// Over a window event the chunk is "seg\nt0\nt1\nn\njson": the (large) JSON
// isn't escaped a second time.
export const encodeChunk = (c: ReplayChunk): string => `${c.seg}\n${c.t0}\n${c.t1}\n${c.n}\n${c.json}`;

export function decodeChunk(text: string): ReplayChunk | null {
  let at = 0;
  const head: number[] = [];
  for (let i = 0; i < 4; i++) {
    const end = text.indexOf("\n", at);
    if (end < 0) return null;
    head.push(Number(text.slice(at, end)));
    at = end + 1;
  }
  const json = text.slice(at);
  const [seg, t0, t1, n] = head as [number, number, number, number];
  if (![seg, t0, t1, n].every(Number.isFinite) || n < 1 || !json.startsWith("[")) return null;
  return { seg, t0, t1, n, json };
}
