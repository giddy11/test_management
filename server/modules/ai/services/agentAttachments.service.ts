// modules/ai/services/agentAttachments.service.ts
// Lists, downloads and opens the files attached to a bug, a feature request
// or a ticket, for the VS Code agents (see domain/agentAttachments.ts).
//
// Callers check access to the item FIRST; this service trusts the item it is
// given. Downloads only go to Cloudinary (where every attachment is stored),
// are capped in size and time, and are cached for a few minutes so a run that
// opens a zip twice downloads it once. When the account blocks public delivery
// of PDFs and zips, a short-lived signed API URL is used instead.
import type { AiImage } from "../../../infrastructure/ai/aiProvider";
import {
  describeView,
  kindOf,
  openAttachment,
  resolveRef,
  type AgentAttachment,
  type AttachmentContent,
} from "../domain/agentAttachments";

const { BugAttachmentRepository } = require("../../bug/repositories/bugAttachment.repository");
const { FeatureRequestAttachmentRepository } = require("../../featureRequest/repositories/featureRequestAttachment.repository");
const { FeedbackCommentRepository } = require("../../feedback/repositories/feedbackComment.repository");
const { StorageService } = require("../../../shared/services/storage.service");

export const MAX_DOWNLOAD_BYTES = 15 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 20_000;
const CACHE_TTL_MS = 10 * 60_000;
const CACHE_MAX_BYTES = 150 * 1024 * 1024;
// Text from the most recent views stays in the prompt; older ones are in the agent's notes.
const RECENT_TEXT_VIEWS = 3;
const ALLOWED_HOST = /(^|\.)cloudinary\.com$/i;

type Fetch = (url: string, init: { signal: AbortSignal; redirect: "follow" }) => Promise<{
  ok: boolean;
  status: number;
  url: string;
  headers: { get(name: string): string | null };
  arrayBuffer(): Promise<ArrayBuffer>;
}>;

interface HistoryLike {
  action: string;
  path: string;
  startLine: number;
  observation: string;
}

export class AttachmentDownloadError extends Error {
  constructor(message: string, readonly status = 0) {
    super(message);
  }
}

const baseName = (url: string) => {
  try {
    return decodeURIComponent(new URL(url).pathname.split("/").pop() || "file");
  } catch {
    return "file";
  }
};
const byTime = <T extends { createdAt?: Date | string | null; id?: string }>(a: T, b: T) =>
  new Date(a.createdAt ?? 0).getTime() - new Date(b.createdAt ?? 0).getTime() || String(a.id ?? "").localeCompare(String(b.id ?? ""));

function number(list: Omit<AgentAttachment, "ref">[]): AgentAttachment[] {
  return list.map((a, i) => ({ ...a, ref: String(i + 1) }));
}

export class AgentAttachmentService {
  static Instance = new AgentAttachmentService();

  private cache = new Map<string, { buf: Buffer; at: number }>();

  constructor(
    private readonly fetchImpl: Fetch = (url, init) => fetch(url, init),
    private readonly storage: { signedDownloadUrl(publicId: string, resourceType: string): string } = StorageService.Instance,
    private readonly repos = {
      bugs: BugAttachmentRepository.Instance as { findByBug(id: string): Promise<any[]> },
      requests: FeatureRequestAttachmentRepository.Instance as { findByFeatureRequest(id: string): Promise<any[]> },
      comments: FeedbackCommentRepository.Instance as { findByFeedback(id: string): Promise<any[]> },
    }
  ) {}

  // ── What's attached ────────────────────────────────────────────────────────

  private fromRows(rows: any[], source: string): Omit<AgentAttachment, "ref">[] {
    return [...rows].sort(byTime).map((r) => {
      const kind = kindOf(r.fileName ?? baseName(r.fileUrl), r.mimeType);
      return {
        name: r.fileName ?? baseName(r.fileUrl),
        kind,
        mimeType: r.mimeType ?? null,
        bytes: r.fileSizeBytes != null ? Number(r.fileSizeBytes) : null,
        url: r.fileUrl,
        publicId: r.filePublicId ?? null,
        resourceType: kind === "image" ? "image" : "raw",
        source,
      };
    });
  }

  async forBug(bugId: string): Promise<AgentAttachment[]> {
    return number(this.fromRows(await this.repos.bugs.findByBug(bugId), "on the bug"));
  }

  async forFeatureRequest(featureRequestId: string): Promise<AgentAttachment[]> {
    return number(this.fromRows(await this.repos.requests.findByFeatureRequest(featureRequestId), "on the feature request"));
  }

  // The files the ticket was raised with, then those from its conversation, oldest first.
  // File names are masked with `mask` (they can hold a customer's email).
  async forTicket(fb: { id: string; attachments?: { id: string; url: string; publicId?: string | null; fileName?: string | null; mimeType?: string | null; fileSizeBytes?: number | null; createdAt?: Date | string }[] }, mask: (s: string) => string = (s) => s): Promise<AgentAttachment[]> {
    // Mask a name but keep its extension, which says what the file is.
    const maskName = (raw: string) => {
      const ext = /\.[a-z0-9]{1,5}$/i.exec(raw)?.[0] ?? "";
      return mask(raw.slice(0, raw.length - ext.length)) + ext;
    };
    // No recorded type means a screenshot from the public form.
    const isDocument = (a: { mimeType?: string | null }) => Boolean(a.mimeType && !a.mimeType.startsWith("image/"));
    const own: Omit<AgentAttachment, "ref">[] = [...(fb.attachments ?? [])].sort(byTime).map((a, i) => {
      const name = isDocument(a)
        ? maskName(a.fileName ?? baseName(a.url))
        : `screenshot-${i + 1}${/\.\w{3,4}$/.exec(baseName(a.url))?.[0] ?? ".png"}`;
      const kind = isDocument(a) ? kindOf(name, a.mimeType) : "image";
      return {
        name,
        kind,
        mimeType: a.mimeType ?? null,
        bytes: a.fileSizeBytes ?? null,
        url: a.url,
        publicId: a.publicId ?? null,
        resourceType: kind === "image" ? "image" : "raw",
        source: "with the ticket",
      };
    });
    // The conversation lives in Firestore; if it's unreachable the agent still gets the screenshots.
    const comments: any[] = await this.repos.comments.findByFeedback(fb.id).catch(() => []);
    const files: Omit<AgentAttachment, "ref">[] = [];
    for (const c of comments) {
      const who = c.authorType === "staff" ? (c.authorRole === "it_support" ? "IT support" : "the team") : "the customer";
      for (const a of c.attachments ?? []) {
        const name = maskName(String(a.name || baseName(a.url)));
        const kind = kindOf(name, a.mimeType);
        files.push({
          name,
          kind,
          mimeType: a.mimeType ?? null,
          bytes: typeof a.bytes === "number" ? a.bytes : null,
          url: a.url,
          publicId: a.publicId ?? null,
          resourceType: kind === "image" ? "image" : "raw",
          source: `in a comment from ${who}`,
        });
      }
    }
    return number([...own, ...files]);
  }

  // ── Downloading ────────────────────────────────────────────────────────────

  private async fetchCapped(url: string): Promise<Buffer> {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new AttachmentDownloadError("its address isn't valid");
    }
    if (parsed.protocol !== "https:" || !ALLOWED_HOST.test(parsed.hostname)) throw new AttachmentDownloadError("it isn't stored where ServiceDesk4u keeps files");
    const res = await this.fetchImpl(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS), redirect: "follow" }).catch((e: Error) => {
      throw new AttachmentDownloadError(e?.name === "TimeoutError" ? "the download took too long" : "the file store couldn't be reached");
    });
    if (res.url && !ALLOWED_HOST.test(new URL(res.url).hostname)) throw new AttachmentDownloadError("the file store redirected elsewhere");
    if (!res.ok) throw new AttachmentDownloadError(`the file store answered ${res.status}`, res.status);
    const length = Number(res.headers.get("content-length") ?? 0);
    if (length > MAX_DOWNLOAD_BYTES) throw new AttachmentDownloadError(`it's too large (${Math.round(length / 1024 / 1024)} MB; the limit is 15 MB)`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_DOWNLOAD_BYTES) throw new AttachmentDownloadError("it's too large (the limit is 15 MB)");
    return buf;
  }

  async download(att: AgentAttachment): Promise<Buffer> {
    const hit = this.cache.get(att.url);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.buf;
    let buf: Buffer;
    try {
      buf = await this.fetchCapped(att.url);
    } catch (e) {
      // Delivery of PDFs and zips can be switched off on the account: ask the API instead.
      const blocked = e instanceof AttachmentDownloadError && [401, 403, 404].includes(e.status);
      if (!blocked || !att.publicId) throw e;
      buf = await this.fetchCapped(this.storage.signedDownloadUrl(att.publicId, att.resourceType));
    }
    this.remember(att.url, buf);
    return buf;
  }

  private remember(url: string, buf: Buffer) {
    this.cache.set(url, { buf, at: Date.now() });
    let total = 0;
    for (const [k, v] of [...this.cache.entries()].reverse()) {
      total += v.buf.length;
      if (total > CACHE_MAX_BYTES || Date.now() - v.at > CACHE_TTL_MS) this.cache.delete(k);
    }
  }

  // ── Opening ────────────────────────────────────────────────────────────────

  async view(attachments: AgentAttachment[], path: string, startLine: number, mask?: (s: string) => string): Promise<AttachmentContent> {
    if (!attachments.length) return { type: "error", message: "Nothing is attached here." };
    const ref = resolveRef(path, attachments);
    if (!ref) return { type: "error", message: `There's no attachment "${path}". Use a number from <attachments> (1–${attachments.length}).` };
    if (ref.attachment.kind === "office_legacy") return { type: "error", message: `${ref.attachment.name} is an old Office file (.doc/.xls/.ppt) and can't be read.` };
    let buf: Buffer;
    try {
      buf = await this.download(ref.attachment);
    } catch (e) {
      return { type: "error", message: `${ref.attachment.name} couldn't be downloaded: ${e instanceof Error ? e.message : String(e)}.` };
    }
    return openAttachment(ref.attachment, buf, { entry: ref.entry, startLine, mask });
  }

  // Fills in what each view_attachment step showed. The extension can't open
  // attachments itself, so the server does it on the next request:
  //   - text: for the last few views (older ones live in the agent's notes);
  //   - an image or PDF: attached to THIS request, only when the agent opened
  //     it on the step just before.
  async resolveViews<H extends HistoryLike>(
    attachments: AgentAttachment[],
    history: H[],
    mask?: (s: string) => string
  ): Promise<{ history: H[]; media: AiImage[]; label: (h: H) => string }> {
    const views = history.map((h, i) => (h.action === "view_attachment" ? i : -1)).filter((i) => i >= 0);
    const recent = new Set(views.slice(-RECENT_TEXT_VIEWS));
    const last = history.length - 1;
    const media: AiImage[] = [];
    const out = history.map((h) => ({ ...h }));
    for (const i of views) {
      const h = out[i];
      if (!recent.has(i) && i !== last) {
        h.observation = "";
        continue;
      }
      const content = await this.view(attachments, h.path, h.startLine, mask);
      if (content.type === "error") h.observation = `Error: ${content.message}`;
      else if (content.type === "text") h.observation = content.text;
      else if (i === last) {
        media.push(content.media);
        h.observation = `${content.summary} It is attached to THIS request: look at it now and write what matters in your note — it won't be shown again.`;
      } else h.observation = `${content.summary} You looked at it earlier — rely on your note.`;
    }
    return { history: out, media, label: (h) => describeView(h.path, h.startLine) };
  }
}
