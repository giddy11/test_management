// modules/flowVideo/domain/narrationTrack.ts
// AI narration of a flow video: its transcript read aloud in another voice, as ONE audio
// track the length of the video, each line starting where it was said in the recording.
//
// The speech model gives one clip per piece of text (no timing); this file decides what to
// read (narrationPlan) and then lays the clips on a timeline (buildTrack):
//   • a line starts at its own time in the video, or right after the previous clip if that ran on;
//   • a clip longer than the time before the next line is sped up (without changing its pitch)
//     by up to MAX_SPEEDUP, and past that it runs on and the next line starts a little late;
//   • nothing is cut off except at the very end of the video.
// Everything here is plain arithmetic on samples (no ffmpeg), so it runs anywhere the server does.
import { parseLines } from "./transcriptClean";

// ── Voices ────────────────────────────────────────────────────────────────────

export interface NarrationVoice {
  // The vendor's own name for it (sent to the speech model as it is).
  id: string;
  tone: string;
}

// Some of Gemini's prebuilt voices, with the way Google describes each. The vendor has more; these
// are enough to choose from. A name the vendor doesn't know fails the request, so keep to its list.
export const NARRATION_VOICES: readonly NarrationVoice[] = [
  { id: "Kore", tone: "Firm" },
  { id: "Puck", tone: "Upbeat" },
  { id: "Charon", tone: "Informative" },
  { id: "Zephyr", tone: "Bright" },
  { id: "Aoede", tone: "Breezy" },
  { id: "Achird", tone: "Friendly" },
  { id: "Sulafat", tone: "Warm" },
  { id: "Sadaltager", tone: "Knowledgeable" },
  { id: "Vindemiatrix", tone: "Gentle" },
  { id: "Algieba", tone: "Smooth" },
  { id: "Schedar", tone: "Even" },
  { id: "Iapetus", tone: "Clear" },
  { id: "Gacrux", tone: "Mature" },
  { id: "Leda", tone: "Youthful" },
  { id: "Fenrir", tone: "Excitable" },
  { id: "Orus", tone: "Firm" },
];

export const isNarrationVoice = (id: string): boolean => NARRATION_VOICES.some((v) => v.id === id);

// ── What to read ──────────────────────────────────────────────────────────────

// The longest video that is narrated: the track is stored as an uncompressed WAV (about 3 MB a
// minute), and the storage account takes at most 100 MB a file.
export const MAX_NARRATION_SECONDS = 20 * 60;
// One request to the speech model reads at most this much; a longer line is read in pieces.
export const MAX_CLIP_CHARS = 900;
// A video whose transcript says more than this isn't narrated (it would be a very long bill).
export const MAX_NARRATION_CLIPS = 400;

export interface NarrationItem {
  // Seconds into the video where the line starts.
  at: number;
  // The words, in pieces of at most MAX_CLIP_CHARS (usually one).
  chunks: string[];
}

export interface NarrationPlan {
  items: NarrationItem[];
  // Seconds the track runs for: the video's length (or, without one, a little past the last line).
  totalSeconds: number;
}

const stampSeconds = (stamp: string): number =>
  stamp
    .replace(/[[\]]/g, "")
    .split(":")
    .reduce((total, part) => total * 60 + Number(part), 0);

// A line cut into pieces of at most `max` characters, at the ends of sentences where it can.
export function splitForSpeech(text: string, max = MAX_CLIP_CHARS): string[] {
  const words = text.replace(/\s+/g, " ").trim();
  if (!words) return [];
  if (words.length <= max) return [words];
  const pieces: string[] = [];
  let current = "";
  const push = () => {
    if (current.trim()) pieces.push(current.trim());
    current = "";
  };
  for (const sentence of words.split(/(?<=[.!?])\s+/)) {
    // A sentence that is itself too long goes word by word.
    for (const part of sentence.length > max ? sentence.split(" ") : [sentence]) {
      if (current && current.length + 1 + part.length > max) push();
      current = current ? `${current} ${part}` : part;
    }
  }
  push();
  return pieces;
}

// The lines of a transcript worth reading aloud, in video order. A line with no time is read right
// after the one before it; one with nothing to say (no letters or digits) is skipped. Null when
// there is nothing to read.
export function narrationPlan(transcript: string, durationSeconds: number | null): NarrationPlan | null {
  const items: NarrationItem[] = [];
  let at = 0;
  for (const line of parseLines(transcript)) {
    if (line.stamp) at = Math.max(at, stampSeconds(line.stamp));
    if (!/[\p{L}\p{N}]/u.test(line.text)) continue;
    items.push({ at, chunks: splitForSpeech(line.text) });
  }
  if (!items.length) return null;
  const last = items[items.length - 1] as NarrationItem;
  const total = durationSeconds && durationSeconds > 0 ? durationSeconds : last.at + 15;
  return { items, totalSeconds: Math.min(total, MAX_NARRATION_SECONDS + 1) };
}

// ── Samples ───────────────────────────────────────────────────────────────────

// The speech model's bytes as samples (it sends 16-bit little-endian, no header).
export function toSamples(pcm: Buffer): Int16Array {
  const count = Math.floor(pcm.length / 2);
  const out = new Int16Array(count);
  for (let i = 0; i < count; i++) out[i] = pcm.readInt16LE(i * 2);
  return out;
}

// Quiet at the start and end of a clip cut away (the model pads each clip), keeping a breath of it.
export function trimSilence(samples: Int16Array, rate: number, threshold = 400): Int16Array {
  const win = Math.max(1, Math.round(rate * 0.01));
  const loud = (from: number): boolean => {
    for (let i = from; i < Math.min(from + win, samples.length); i++) if (Math.abs(samples[i] as number) > threshold) return true;
    return false;
  };
  let first = -1;
  for (let i = 0; i < samples.length; i += win) {
    if (loud(i)) {
      first = i;
      break;
    }
  }
  if (first < 0) return new Int16Array(0);
  let last = first;
  for (let i = samples.length - win; i >= first; i -= win) {
    if (loud(Math.max(0, i))) {
      last = Math.min(samples.length, i + win);
      break;
    }
  }
  const start = Math.max(0, first - Math.round(rate * 0.03));
  const end = Math.min(samples.length, last + Math.round(rate * 0.08));
  return samples.subarray(start, end);
}

// Speeds a clip up by `factor` (> 1) without raising its pitch: short overlapping frames are taken
// from the clip a little further apart than they are laid down (WSOLA), each one slid by a few
// milliseconds to the spot that continues the last one best, so the joins don't click.
export function speedUp(input: Int16Array, factor: number, rate: number): Int16Array {
  if (factor <= 1.001 || input.length < rate * 0.1) return input;
  const win = Math.max(64, Math.round(rate * 0.04) & ~1); // 40 ms
  const hop = win / 2;
  const hopIn = hop * factor;
  const tolerance = Math.round(rate * 0.008);
  const outLength = Math.floor(input.length / factor);
  const out = new Float32Array(outLength + win);
  const weight = new Float32Array(outLength + win);
  const hann = new Float32Array(win);
  for (let i = 0; i < win; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / win);

  const lay = (from: number, at: number) => {
    for (let i = 0; i < win; i++) {
      const w = hann[i] as number;
      out[at + i] = (out[at + i] as number) + (input[from + i] as number) * w;
      weight[at + i] = (weight[at + i] as number) + w;
    }
  };

  let previous = 0;
  lay(0, 0);
  for (let k = 1; k * hop < outLength; k++) {
    const ideal = Math.round(k * hopIn);
    const continues = previous + hop; // where the last frame would carry on from
    if (continues + win > input.length) break;
    let best = Math.min(Math.max(ideal, 0), input.length - win);
    let bestScore = -Infinity;
    const lo = Math.max(0, ideal - tolerance);
    const hi = Math.min(input.length - win, ideal + tolerance);
    for (let candidate = lo; candidate <= hi; candidate += 2) {
      // How alike the candidate is to the natural continuation (every 4th sample is enough to tell).
      let score = 0;
      for (let i = 0; i < hop; i += 4) score += (input[candidate + i] as number) * (input[continues + i] as number);
      if (score > bestScore) {
        bestScore = score;
        best = candidate;
      }
    }
    lay(best, k * hop);
    previous = best;
  }

  const result = new Int16Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const w = weight[i] as number;
    const v = w > 1e-3 ? (out[i] as number) / w : 0;
    result[i] = Math.max(-32768, Math.min(32767, Math.round(v)));
  }
  return result;
}

// ── The track ─────────────────────────────────────────────────────────────────

// A clip is never played faster than this: past it speech stops sounding natural, so it runs on instead.
export const MAX_SPEEDUP = 1.35;
// Quiet between two clips, and between the pieces of one line.
const GAP_SECONDS = 0.1;
// A line gets at least this long, however close the next one is.
const MIN_SLOT_SECONDS = 0.6;

export interface TrackInput {
  at: number;
  // The line's pieces as the speech model gave them.
  clips: Int16Array[];
}

export interface BuiltTrack {
  samples: Int16Array;
  // How many lines were sped up to fit, how late the latest one began (seconds), how many
  // had to be cut short or left out because the video ended first.
  sped: number;
  maxLate: number;
  cutShort: number;
}

export function buildTrack(items: TrackInput[], rate: number, totalSeconds: number): BuiltTrack {
  const total = Math.round(totalSeconds * rate);
  const samples = new Int16Array(total);
  const gap = Math.round(GAP_SECONDS * rate);
  let cursor = 0;
  let sped = 0;
  let maxLate = 0;
  let cutShort = 0;

  items.forEach((item, i) => {
    const start = Math.round(item.at * rate);
    const begin = Math.max(start, cursor);
    // The line's pieces trimmed and joined, with a short pause between them.
    const parts = item.clips.map((c) => trimSilence(c, rate)).filter((c) => c.length > 0);
    if (!parts.length) return;
    const length = parts.reduce((n, p) => n + p.length, 0) + gap * (parts.length - 1);
    let clip: Int16Array = new Int16Array(length);
    let offset = 0;
    for (const p of parts) {
      clip.set(p, offset);
      offset += p.length + gap;
    }

    const nextStart = i + 1 < items.length ? Math.round((items[i + 1] as TrackInput).at * rate) : total;
    const slot = Math.max(Math.round(MIN_SLOT_SECONDS * rate), nextStart - begin);
    if (clip.length > slot) {
      const factor = Math.min(MAX_SPEEDUP, clip.length / slot);
      if (factor > 1.02) {
        clip = speedUp(clip, factor, rate);
        sped++;
      }
    }

    if (begin >= total) {
      cutShort++;
      return;
    }
    const room = total - begin;
    if (clip.length > room) cutShort++;
    samples.set(clip.subarray(0, Math.min(clip.length, room)), begin);
    cursor = begin + clip.length + gap;
    maxLate = Math.max(maxLate, (begin - start) / rate);
  });

  return { samples, sped, maxLate, cutShort };
}

// A WAV file of the samples (mono, 16-bit).
export function toWav(samples: Int16Array, rate: number): Buffer {
  const data = samples.length * 2;
  const wav = Buffer.alloc(44 + data);
  wav.write("RIFF", 0, "ascii");
  wav.writeUInt32LE(36 + data, 4);
  wav.write("WAVE", 8, "ascii");
  wav.write("fmt ", 12, "ascii");
  wav.writeUInt32LE(16, 16); // size of this block
  wav.writeUInt16LE(1, 20); // plain PCM
  wav.writeUInt16LE(1, 22); // mono
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28); // bytes a second
  wav.writeUInt16LE(2, 32); // bytes a sample
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36, "ascii");
  wav.writeUInt32LE(data, 40);
  for (let i = 0; i < samples.length; i++) wav.writeInt16LE(samples[i] as number, 44 + i * 2);
  return wav;
}

// What the person is told about timing, when it didn't all fit; null when it did.
export function timingNote(t: Pick<BuiltTrack, "sped" | "maxLate" | "cutShort">): string | null {
  const parts: string[] = [];
  if (t.maxLate >= 1) parts.push(`some lines start up to ${Math.round(t.maxLate)} s after they do in the video, because the voice took longer to say them`);
  if (t.cutShort) parts.push(`${t.cutShort === 1 ? "one line was" : `${t.cutShort} lines were`} cut short or left out because the video ended first`);
  if (!parts.length) return t.sped ? `${t.sped === 1 ? "One line was" : `${t.sped} lines were`} sped up a little to keep to the video's pace.` : null;
  const text = parts.join("; and ");
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`.slice(0, 300);
}
