// lib/screenshots.ts — screenshots for the AI to read. Downscaled and
// re-encoded in the browser so two fit inside the API's 1 MB body limit
// (the server takes at most 450,000 base64 characters each).

export interface DraftImage {
  mimeType: "image/jpeg"
  data: string // base64, no data: prefix
}

const MAX_CHARS = 440_000

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error(`Couldn't read ${file.name}`))
    }
    img.src = url
  })
}

export async function toDraftImage(file: File): Promise<DraftImage | null> {
  if (!file.type.startsWith("image/")) return null
  const img = await loadImage(file)
  for (const [maxSide, quality] of [
    [1600, 0.85],
    [1280, 0.75],
    [960, 0.65],
    [720, 0.55],
  ] as const) {
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight))
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    const ctx = canvas.getContext("2d")
    if (!ctx) return null
    ctx.fillStyle = "#fff" // transparent PNGs become white, not black
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const data = canvas.toDataURL("image/jpeg", quality).split(",")[1] ?? ""
    if (data.length <= MAX_CHARS) return { mimeType: "image/jpeg", data }
  }
  return null
}

// The first two images among the files, ready to send.
export async function draftImagesFrom(files: File[]): Promise<DraftImage[]> {
  const images = files.filter((f) => f.type.startsWith("image/")).slice(0, 2)
  const out = await Promise.all(images.map((f) => toDraftImage(f).catch(() => null)))
  return out.filter((x): x is DraftImage => x !== null)
}

// A screenshot pasted from the clipboard (Print Screen, Snipping Tool), as a File.
export function pastedImages(e: React.ClipboardEvent): File[] {
  return Array.from(e.clipboardData?.items ?? [])
    .filter((i) => i.kind === "file" && i.type.startsWith("image/"))
    .map((i) => i.getAsFile())
    .filter((f): f is File => f !== null)
    .map((f) => new File([f], f.name && f.name !== "image.png" ? f.name : `screenshot-${Date.now()}.png`, { type: f.type }))
}
