// lib/replayMarkers.ts — a red marker on a session replay's timeline at every
// click that did nothing (FR-20261208-417): the dead click shows without
// watching the whole replay. rrweb-player draws custom events (type 5) as
// markers on its progress bar, coloured by their tag, the tag as the marker's
// title; clicking there jumps to that moment. Used by the web app's
// SessionReplayDialog and the Chrome extension's replay page. No rrweb import:
// the events are only sorted by time here.
import { clickOutcome, isClickStep, type BrowserLog } from "./browserLog"

export const DEAD_CLICK_COLOR = "#dc2626"
/** The start of every marker's title, for styling them: [title^="No effect"]. */
export const DEAD_CLICK_TAG = "No effect"

const CUSTOM_EVENT = 5 // rrweb's EventType.Custom

/**
 * The replay's events with a marker at each click that sent no request and
 * changed nothing on the page, and the tags to colour them by (rrweb-player's
 * `tags` prop). Clicks outside the replay's time span get none.
 */
export function withDeadClickMarkers<E extends { timestamp: number }>(events: E[], log: BrowserLog | null): { events: E[]; tags: Record<string, string>; count: number } {
  if (!log || events.length < 2) return { events, tags: {}, count: 0 }
  const start = events[0]!.timestamp
  const end = events[events.length - 1]!.timestamp
  const tags: Record<string, string> = {}
  const markers = log.steps
    .filter((s) => s.t > start && s.t < end && isClickStep(s) && clickOutcome(log, s).verdict === "no-effect")
    .map((s) => {
      const tag = `${DEAD_CLICK_TAG}: ${s.text}`.slice(0, 160)
      tags[tag] = DEAD_CLICK_COLOR
      return { type: CUSTOM_EVENT, data: { tag, payload: {} }, timestamp: s.t } as unknown as E
    })
  if (!markers.length) return { events, tags, count: 0 }
  // Each marker goes after the events at or before its time.
  const merged = [...events, ...markers].sort((a, b) => a.timestamp - b.timestamp)
  return { events: merged, tags, count: markers.length }
}
