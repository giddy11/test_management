// The click screenshots of a flow video (components/flowVideos/ShotSteps.tsx).
import { stamp } from "@/lib/transcript"
import type { PublicFlowVideoShot } from "@/types/flowVideo.types"

// The screenshot being shown at `seconds` into the video: the last one whose click has
// happened. -1 before the first. `shots` are in the order they happened.
export function activeShot(shots: { atMs: number }[], seconds: number): number {
  let found = -1
  shots.forEach((shot, i) => {
    if (shot.atMs / 1000 <= seconds) found = i
  })
  return found
}

// Which screenshots go with which step of a user flow, by time: a click belongs to the
// last step that had begun when it happened (and one before the first step goes to the
// first). Returns, for each step, the indexes into `shots`. Steps with no time get none;
// with no timed step at all, nothing is matched.
export function shotsByStep(steps: { at: number | null }[], shots: { atMs: number }[]): number[][] {
  const result: number[][] = steps.map(() => [])
  const timed = steps.flatMap((step, i) => (step.at !== null ? [{ i, at: step.at }] : [])).sort((a, b) => a.at - b.at || a.i - b.i)
  if (!timed.length) return result
  shots.forEach((shot, n) => {
    const t = shot.atMs / 1000
    let owner = timed[0]!
    for (const step of timed) if (step.at <= t) owner = step
    result[owner.i]!.push(n)
  })
  return result
}

// ── Copying a guide with its pictures ───────────────────────────────────────

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

// How wide a picture is in a pasted document, in pixels (a page's width, about).
const COPY_WIDTH = 560

// A screenshot as a picture a document can hold, with the click ringed in red the way
// the page shows it: drawn on a copy of the image and returned as a data address, so
// the marked picture is what gets pasted. If the picture can't be read for drawing
// (the storage didn't allow it), the plain address is returned and the document fetches
// it itself, without the ring.
export async function markedPicture(shot: PublicFlowVideoShot): Promise<string> {
  try {
    const img = new Image()
    img.crossOrigin = "anonymous"
    img.src = shot.url
    await img.decode()
    const scale = Math.min(1, 960 / img.naturalWidth)
    const w = Math.round(img.naturalWidth * scale)
    const h = Math.round(img.naturalHeight * scale)
    const canvas = document.createElement("canvas")
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext("2d")
    if (!ctx) return shot.url
    ctx.drawImage(img, 0, 0, w, h)
    if (shot.x !== null && shot.y !== null) {
      const cx = shot.x * w
      const cy = shot.y * h
      const r = Math.max(14, w * 0.022)
      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, Math.PI * 2)
      ctx.fillStyle = "rgba(244, 63, 94, 0.25)"
      ctx.fill()
      ctx.lineWidth = Math.max(2, w * 0.003)
      ctx.strokeStyle = "#f43f5e"
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(cx, cy, Math.max(2.5, r * 0.15), 0, Math.PI * 2)
      ctx.fillStyle = "#f43f5e"
      ctx.fill()
    }
    return canvas.toDataURL("image/jpeg", 0.85)
  } catch {
    return shot.url
  }
}

// The picture of each screenshot, by id, ready to put in a document.
export async function markedPictures(shots: PublicFlowVideoShot[]): Promise<Map<string, string>> {
  const pictures = await Promise.all(shots.map((s) => markedPicture(s)))
  return new Map(shots.map((s, i) => [s.id, pictures[i]!]))
}

// An <img> for a document: sized, with the step as its description.
export const pictureHtml = (src: string, alt: string) => `<p><img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" width="${COPY_WIDTH}" style="max-width:100%;height:auto;border:1px solid #cccccc"></p>`

// The click-by-click guide as a formatted document: a title and a numbered list, each
// step what was clicked, its time and the picture.
export function shotGuideHtml(title: string, shots: PublicFlowVideoShot[], pictures: Map<string, string>): string {
  const steps = shots
    .map((shot) => {
      const label = shot.label || "Click"
      return `<li><p><strong>${escapeHtml(label)}</strong> <em style="color:#666666">(${stamp(shot.atMs / 1000)})</em></p>${pictures.has(shot.id) ? pictureHtml(pictures.get(shot.id)!, label) : ""}</li>`
    })
    .join("")
  return `<h1>${escapeHtml(title)}</h1><ol>${steps}</ol>`
}

// The same with no pictures and no markup characters, for a field that can't hold them.
export function shotGuideText(title: string, shots: PublicFlowVideoShot[]): string {
  return [title, "", ...shots.map((shot, i) => `${i + 1}. ${shot.label || "Click"} (${stamp(shot.atMs / 1000)})`)].join("\n")
}
