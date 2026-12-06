// lib/webm.ts — the same as the browser extension's src/shared/webm.ts (keep them alike).
// A screen recording made with MediaRecorder is a WebM file that doesn't say
// how long it is (it's written while it's still being recorded). Browsers then
// play it but can't skip ahead, and the length reads as infinity. This adds
// the one missing field, the Duration, to the file's Info block; nothing else
// in the file changes. If the file isn't laid out as expected it is returned
// as it is.
const EBML_HEADER = 0x1a45dfa3;
const SEGMENT = 0x18538067;
const INFO = 0x1549a966;
const DURATION = 0x4489;
const HEAD_BYTES = 4096; // the Info block is in the first few hundred bytes

// An element id keeps its length-marker bits (that's how ids are written).
function readId(b: Uint8Array, at: number): { id: number; len: number } | null {
  const first = b[at];
  if (first === undefined || first === 0) return null;
  const len = Math.clz32(first) - 23; // leading zero bits of the byte, plus one
  if (len > 4 || at + len > b.length) return null;
  let id = 0;
  for (let i = 0; i < len; i++) id = id * 256 + b[at + i]!;
  return { id, len };
}

// An element size: the marker bits are dropped. All-ones means "unknown".
function readSize(b: Uint8Array, at: number): { value: number | null; len: number } | null {
  const first = b[at];
  if (first === undefined || first === 0) return null;
  const len = Math.clz32(first) - 23;
  if (at + len > b.length) return null;
  let value = first & (0xff >> len);
  let allOnes = value === 0xff >> len;
  for (let i = 1; i < len; i++) {
    const byte = b[at + i]!;
    value = value * 256 + byte;
    if (byte !== 0xff) allOnes = false;
  }
  return { value: allOnes ? null : value, len };
}

function writeSize(value: number, minLen = 1): Uint8Array {
  let len = minLen;
  while (len < 8 && value >= 2 ** (7 * len) - 1) len++;
  const out = new Uint8Array(len);
  let rest = value;
  for (let i = len - 1; i >= 0; i--) {
    out[i] = rest % 256;
    rest = Math.floor(rest / 256);
  }
  out[0]! |= 1 << (8 - len);
  return out;
}

const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

// The start of the file with the Duration added (in milliseconds, which is the
// unit MediaRecorder's files count in), and how many bytes of the original it
// replaces; null when there's nothing to do or the layout isn't the usual one.
export function addDuration(head: Uint8Array, ms: number): { bytes: Uint8Array; replaces: number } | null {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  let at = 0;
  const top = readId(head, at);
  if (top?.id !== EBML_HEADER) return null;
  at += top.len;
  const headerSize = readSize(head, at);
  if (!headerSize || headerSize.value === null) return null;
  at += headerSize.len + headerSize.value;

  const segment = readId(head, at);
  if (segment?.id !== SEGMENT) return null;
  const segmentSizeAt = at + segment.len;
  const segmentSize = readSize(head, segmentSizeAt);
  if (!segmentSize) return null;
  at = segmentSizeAt + segmentSize.len;

  for (let guard = 0; guard < 20 && at < head.length; guard++) {
    const id = readId(head, at);
    if (!id) return null;
    const sizeAt = at + id.len;
    const size = readSize(head, sizeAt);
    if (!size || size.value === null) return null;
    const bodyAt = sizeAt + size.len;
    const end = bodyAt + size.value;
    if (end > head.length) return null;
    if (id.id !== INFO) {
      at = end;
      continue;
    }
    // Info found. Leave it alone if it already has a Duration.
    for (let p = bodyAt; p < end; ) {
      const child = readId(head, p);
      const childSize = child ? readSize(head, p + child.len) : null;
      if (!child || !childSize || childSize.value === null) return null;
      if (child.id === DURATION) return null;
      p += child.len + childSize.len + childSize.value;
    }
    const duration = new Uint8Array(11);
    duration.set([0x44, 0x89, 0x88]);
    new DataView(duration.buffer).setFloat64(3, ms);
    const body = concat(head.subarray(bodyAt, end), duration);
    const newInfo = concat(head.subarray(at, sizeAt), writeSize(body.length), body);
    let before = head.subarray(0, at);
    // A segment with a known size has to grow by what was added.
    if (segmentSize.value !== null) {
      const grown = writeSize(segmentSize.value + (newInfo.length - (end - at)), segmentSize.len);
      if (grown.length !== segmentSize.len) return null;
      before = concat(head.subarray(0, segmentSizeAt), grown, head.subarray(segmentSizeAt + segmentSize.len, at));
    }
    return { bytes: concat(before, newInfo), replaces: end };
  }
  return null;
}

// The recording with its length filled in, so it can be skipped through.
export async function withDuration(file: Blob, ms: number): Promise<Blob> {
  try {
    const head = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
    const fixed = addDuration(head, ms);
    return fixed ? new Blob([fixed.bytes as BlobPart, file.slice(fixed.replaces)], { type: file.type }) : file;
  } catch {
    return file;
  }
}
