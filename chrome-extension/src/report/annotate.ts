// src/report/annotate.ts
// Marking up the screenshot before it's attached: boxes, arrows, a pen,
// text, and a pixelating "hide" tool for anything private on screen.
// The canvas holds the screenshot at full size; the page shows it scaled.
import { h } from "../shared/dom";

export type Tool = "box" | "arrow" | "pen" | "text" | "hide";

interface Point {
  x: number;
  y: number;
}

type Shape =
  | { tool: "box" | "arrow" | "hide"; color: string; from: Point; to: Point }
  | { tool: "pen"; color: string; points: Point[] }
  | { tool: "text"; color: string; at: Point; text: string };

export const COLORS = ["#e5322d", "#f59e0b", "#16a34a", "#2563eb", "#111827"];

export interface ScreenshotMark {
  kind: "box" | "arrow" | "pen" | "text";
  x: number;
  y: number;
  width?: number;
  height?: number;
  text?: string;
}

export class Annotator {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private shapes: Shape[] = [];
  private drawing: Shape | null = null;
  tool: Tool = "box";
  color = COLORS[0]!;
  onChange: () => void = () => undefined;

  constructor(
    private readonly wrap: HTMLElement,
    private readonly image: HTMLImageElement
  ) {
    this.canvas = h("canvas", { class: "shot", "aria-label": "Screenshot. Drag to mark it up." });
    this.canvas.width = image.naturalWidth;
    this.canvas.height = image.naturalHeight;
    this.ctx = this.canvas.getContext("2d")!;
    wrap.replaceChildren(this.canvas);
    this.canvas.addEventListener("pointerdown", (e) => this.down(e));
    this.canvas.addEventListener("pointermove", (e) => this.move(e));
    this.canvas.addEventListener("pointerup", () => this.up());
    this.canvas.addEventListener("pointercancel", () => this.up());
    this.render();
  }

  get hasMarks(): boolean {
    return this.shapes.length > 0;
  }

  // What the tester marked, in the screenshot's own pixels, for the AI: boxes,
  // arrows (where they point), freehand marks (the area they cover) and text
  // notes. Hidden areas are left out: they're private.
  marks(): ScreenshotMark[] {
    const out: ScreenshotMark[] = [];
    for (const s of this.shapes) {
      if (s.tool === "box") {
        const { x, y, w, h: ht } = rect(s.from, s.to);
        out.push({ kind: "box", x, y, width: w, height: ht });
      } else if (s.tool === "arrow") out.push({ kind: "arrow", x: s.to.x, y: s.to.y });
      else if (s.tool === "pen") {
        const xs = s.points.map((p) => p.x);
        const ys = s.points.map((p) => p.y);
        const x = Math.min(...xs);
        const y = Math.min(...ys);
        out.push({ kind: "pen", x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y });
      } else if (s.tool === "text") out.push({ kind: "text", x: s.at.x, y: s.at.y, text: s.text });
    }
    return out;
  }

  undo(): void {
    this.shapes.pop();
    this.render();
    this.onChange();
  }

  clear(): void {
    this.shapes = [];
    this.render();
    this.onChange();
  }

  // The marked-up screenshot. maxWidth scales it down (for the AI's copy).
  toBlob(type: "image/png" | "image/jpeg", quality = 0.85, maxWidth?: number): Promise<Blob> {
    let source: HTMLCanvasElement = this.canvas;
    if (maxWidth && this.canvas.width > maxWidth) {
      source = document.createElement("canvas");
      source.width = maxWidth;
      source.height = Math.round((this.canvas.height * maxWidth) / this.canvas.width);
      const c = source.getContext("2d")!;
      c.imageSmoothingQuality = "high";
      c.drawImage(this.canvas, 0, 0, source.width, source.height);
    }
    return new Promise((resolve, reject) => source.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't save the screenshot"))), type, quality));
  }

  private point(e: PointerEvent): Point {
    const r = this.canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * this.canvas.width) / r.width, y: ((e.clientY - r.top) * this.canvas.height) / r.height };
  }

  private down(e: PointerEvent): void {
    if (e.button !== 0) return;
    const p = this.point(e);
    if (this.tool === "text") {
      this.askText(e, p);
      return;
    }
    this.canvas.setPointerCapture(e.pointerId);
    this.drawing = this.tool === "pen" ? { tool: "pen", color: this.color, points: [p] } : { tool: this.tool, color: this.color, from: p, to: p };
  }

  private move(e: PointerEvent): void {
    if (!this.drawing) return;
    const p = this.point(e);
    if (this.drawing.tool === "pen") this.drawing.points.push(p);
    else if (this.drawing.tool !== "text") this.drawing.to = p;
    this.render();
  }

  private up(): void {
    if (!this.drawing) return;
    const d = this.drawing;
    this.drawing = null;
    const tiny = d.tool === "pen" ? d.points.length < 2 : d.tool !== "text" && Math.hypot(d.to.x - d.from.x, d.to.y - d.from.y) < 4;
    if (!tiny) {
      this.shapes.push(d);
      this.onChange();
    }
    this.render();
  }

  // A text box where the tester clicked; Enter or leaving it places the text.
  private askText(e: PointerEvent, at: Point): void {
    const input = h("input", { type: "text", class: "shot-text", placeholder: "Type, then Enter" });
    const r = this.wrap.getBoundingClientRect();
    input.style.left = `${e.clientX - r.left}px`;
    input.style.top = `${e.clientY - r.top - 14}px`;
    input.style.color = this.color;
    let done = false;
    const commit = () => {
      if (done) return;
      done = true;
      const text = input.value.trim();
      input.remove();
      if (text) {
        this.shapes.push({ tool: "text", color: this.color, at, text });
        this.render();
        this.onChange();
      }
    };
    input.addEventListener("keydown", (k) => {
      if (k.key === "Enter") commit();
      if (k.key === "Escape") {
        done = true;
        input.remove();
      }
    });
    input.addEventListener("blur", commit);
    this.wrap.append(input);
    setTimeout(() => input.focus());
  }

  private render(): void {
    const { ctx, canvas } = this;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(this.image, 0, 0);
    for (const s of this.drawing ? [...this.shapes, this.drawing] : this.shapes) this.draw(s);
  }

  private draw(s: Shape): void {
    const { ctx } = this;
    const line = Math.max(3, Math.round(this.canvas.width / 400));
    ctx.save();
    ctx.strokeStyle = s.color;
    ctx.fillStyle = s.color;
    ctx.lineWidth = line;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    switch (s.tool) {
      case "box": {
        const { x, y, w, h: ht } = rect(s.from, s.to);
        ctx.strokeRect(x, y, w, ht);
        break;
      }
      case "hide": {
        const { x, y, w, h: ht } = rect(s.from, s.to);
        if (w < 1 || ht < 1) break;
        // Pixelate: shrink the region a lot, then stretch it back unsmoothed.
        const block = Math.max(8, Math.round(this.canvas.width / 120));
        const small = document.createElement("canvas");
        small.width = Math.max(1, Math.round(w / block));
        small.height = Math.max(1, Math.round(ht / block));
        small.getContext("2d")!.drawImage(this.image, x, y, w, ht, 0, 0, small.width, small.height);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(small, 0, 0, small.width, small.height, x, y, w, ht);
        break;
      }
      case "arrow": {
        const { from, to } = s;
        const angle = Math.atan2(to.y - from.y, to.x - from.x);
        const head = line * 5;
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(to.x - Math.cos(angle) * head * 0.6, to.y - Math.sin(angle) * head * 0.6);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(to.x, to.y);
        ctx.lineTo(to.x - head * Math.cos(angle - Math.PI / 7), to.y - head * Math.sin(angle - Math.PI / 7));
        ctx.lineTo(to.x - head * Math.cos(angle + Math.PI / 7), to.y - head * Math.sin(angle + Math.PI / 7));
        ctx.closePath();
        ctx.fill();
        break;
      }
      case "pen": {
        ctx.beginPath();
        s.points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
        ctx.stroke();
        break;
      }
      case "text": {
        const size = Math.max(16, Math.round(this.canvas.width / 70));
        ctx.font = `600 ${size}px system-ui, sans-serif`;
        ctx.textBaseline = "middle";
        // A white halo so the text reads on any background.
        ctx.lineWidth = Math.max(3, size / 5);
        ctx.strokeStyle = "rgba(255,255,255,0.9)";
        ctx.strokeText(s.text, s.at.x, s.at.y);
        ctx.fillText(s.text, s.at.x, s.at.y);
        break;
      }
    }
    ctx.restore();
  }
}

function rect(a: Point, b: Point) {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Couldn't open the image"));
    img.src = src;
  });
}

// Another way to get a screenshot when the capture had none (started from the
// side panel without Chrome's activeTab grant): the tester picks the tab or
// window in Chrome's own share dialog and one frame is taken.
export async function screenshotByScreenShare(): Promise<string> {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false, preferCurrentTab: false, selfBrowserSurface: "exclude" } as DisplayMediaStreamOptions);
  try {
    const video = document.createElement("video");
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    await new Promise((r) => setTimeout(r, 300)); // let the first real frame arrive
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d")!.drawImage(video, 0, 0);
    return canvas.toDataURL("image/png");
  } finally {
    stream.getTracks().forEach((t) => t.stop());
  }
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
