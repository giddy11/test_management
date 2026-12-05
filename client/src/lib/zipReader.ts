// lib/zipReader.ts — reads one file out of a .zip in the browser, inflated with
// the built-in DecompressionStream. Enough for the session-replay.zip files the
// Chrome extension attaches to bugs (session-replay.json + page-log.json); the
// matching writer is chrome-extension/src/shared/zip.ts.

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

// The first file whose name matches, or null. Reads the central directory, so
// archives re-saved by other tools work too.
export async function readZipEntry(buffer: ArrayBuffer, match: (name: string) => boolean): Promise<Uint8Array | null> {
  const view = new DataView(buffer)
  const bytes = new Uint8Array(buffer)
  let eocd = -1
  for (let i = buffer.byteLength - 22; i >= Math.max(0, buffer.byteLength - 65_557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error("Not a zip file")
  const count = view.getUint16(eocd + 10, true)
  let p = view.getUint32(eocd + 16, true)
  for (let i = 0; i < count; i++) {
    if (view.getUint32(p, true) !== 0x02014b50) break
    const method = view.getUint16(p + 10, true)
    const size = view.getUint32(p + 20, true)
    const nameLength = view.getUint16(p + 28, true)
    const extraLength = view.getUint16(p + 30, true)
    const commentLength = view.getUint16(p + 32, true)
    const localOffset = view.getUint32(p + 42, true)
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLength))
    if (match(name)) {
      const start = localOffset + 30 + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true)
      const data = bytes.subarray(start, start + size)
      if (method === 0) return data
      if (method === 8) return inflate(data)
      throw new Error(`Unsupported compression in ${name}`)
    }
    p += 46 + nameLength + extraLength + commentLength
  }
  return null
}
