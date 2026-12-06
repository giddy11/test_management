// src/shared/guest.ts
// Customers reporting without an account: people who use one of the
// organisation's products (not its team) send a bug, a feature request or a
// complaint about it, with the screenshot, the page's errors and an AI
// write-up. It lands in that product's Feedback in ServiceDesk4u, through the
// product's public ticket form (server: /api/v1/public/feedback).
//
// Which product: the site they're on, when one product lists it and lets
// customers report from the extension (GET …/extension/site, only the host is
// sent), or the product's feedback link, which the team shares and the
// customer pastes once. Both are remembered here, with the customer's name,
// email and phone, in this browser only.
import { ApiError } from "./api";
import { endpoints } from "./settings";
import { siteHost } from "./siteProject";

const PROFILE_KEY = "guest:profile";
const PRODUCTS_KEY = "guest:products"; // host → token, the product pasted for a site
const LAST_KEY = "guest:lastProduct";
const MODE_KEY = "guest:mode";
const TICKETS_KEY = "guest:tickets"; // [{ id, ticketSecret }] for tickets sent from here
const EMAIL_CODE_KEY = "guest:emailSession"; // optional { email, code } for tickets sent elsewhere
export const GUEST_VIEW_KEY = "guest:showView"; // { view: "report" | "tickets", ticketId?, at }

const VERSION = chrome.runtime.getManifest().version;

export type GuestReportType = "bug" | "feature_request" | "complaint";
export const GUEST_TYPES: { value: GuestReportType; label: string; icon: string }[] = [
  { value: "bug", label: "Something's broken", icon: "🐞" },
  { value: "feature_request", label: "An idea or request", icon: "💡" },
  { value: "complaint", label: "A complaint", icon: "😟" },
];

export interface GuestProfile {
  name: string;
  email: string;
  phone: string; // E.164: "+2348012345678"
}

export interface GuestProduct {
  token: string;
  projectName: string;
  clientCompanyName: string | null;
  extensionReports: boolean; // false: the team hasn't let customers report from the extension
  how: "site" | "link";
}

// Signed out, the extension opens on the customer view; "team" once someone
// chose Team sign-in here, so the sign-in form comes first for them.
export async function guestMode(): Promise<"customer" | "team"> {
  return ((await chrome.storage.local.get(MODE_KEY))[MODE_KEY] as "team" | undefined) ?? "customer";
}
export const setGuestMode = (mode: "customer" | "team") => chrome.storage.local.set({ [MODE_KEY]: mode });

export async function getProfile(): Promise<GuestProfile | null> {
  return ((await chrome.storage.local.get(PROFILE_KEY))[PROFILE_KEY] as GuestProfile | undefined) ?? null;
}
export const setProfile = (p: GuestProfile) => chrome.storage.local.set({ [PROFILE_KEY]: p });

// "+234 801 234 5678", "+234-801…" → "+2348012345678"; null when it isn't a
// full international number (the server takes E.164 only).
export function phoneE164(input: string): string | null {
  const s = input.trim().replace(/[\s().-]/g, "").replace(/^00/, "+");
  return /^\+[1-9]\d{6,14}$/.test(s) ? s : null;
}

// The form's token from a pasted link (".../feedback/<uuid>") or the bare code.
export function tokenFrom(text: string): string | null {
  return text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0]?.toLowerCase() ?? null;
}

// ── The API (no account) ─────────────────────────────────────────────────────

async function publicCall<T>(method: string, path: string, body?: unknown, timeoutMs = 30_000): Promise<T> {
  const { apiUrl } = await endpoints();
  const isForm = body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`${apiUrl}/api/v1/public/feedback${path}`, {
      method,
      headers: {
        ...(body !== undefined && !isForm ? { "Content-Type": "application/json" } : {}),
        "X-ServiceDesk4u-Client": `chrome-extension ${VERSION}`,
      },
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const timedOut = e instanceof DOMException && e.name === "TimeoutError";
    throw new ApiError(timedOut ? "ServiceDesk4u took too long to answer." : "Could not reach ServiceDesk4u. Check your connection and try again.", 0);
  }
  const envelope = (await res.json().catch(() => null)) as { success: boolean; message: string; data: T; errors?: { message: string }[] } | null;
  if (!res.ok || !envelope?.success) {
    const field = envelope?.errors?.[0]?.message;
    throw new ApiError(field ? `${envelope?.message ?? "Request failed"}: ${field}` : envelope?.message ?? `Request failed (${res.status})`, res.status);
  }
  return envelope.data;
}

async function productInfo(token: string, how: GuestProduct["how"]): Promise<GuestProduct> {
  const form = await publicCall<{ projectName: string; clientCompanyName: string | null; extensionReports?: boolean }>("GET", `/${token}`);
  return { token, projectName: form.projectName, clientCompanyName: form.clientCompanyName, extensionReports: Boolean(form.extensionReports), how };
}

// The product for this page: the one pasted for this site, else the site's
// own (when one product lists it), else the last one used. null: ask for the link.
export async function findProduct(url: string | undefined): Promise<GuestProduct | null> {
  const host = siteHost(url);
  const products = ((await chrome.storage.local.get(PRODUCTS_KEY))[PRODUCTS_KEY] as Record<string, string> | undefined) ?? {};
  const pasted = host ? products[host] : undefined;
  if (pasted) {
    const p = await productInfo(pasted, "link").catch(() => null);
    if (p) return p;
  }
  if (host) {
    const found = await publicCall<{ token: string; projectName: string } | null>("GET", `/extension/site?site=${encodeURIComponent(host)}`).catch(() => null);
    if (found) {
      const p = await productInfo(found.token, "site").catch(() => null);
      if (p) return p;
    }
  }
  const last = (await chrome.storage.local.get(LAST_KEY))[LAST_KEY] as string | undefined;
  if (last) return productInfo(last, "link").catch(() => null);
  return null;
}

// A pasted link: checked with the server, then remembered for this site.
export async function useProductLink(text: string, url: string | undefined): Promise<GuestProduct> {
  const token = tokenFrom(text);
  if (!token) throw new Error("That doesn't look like a feedback link. Ask the product's team for it: it looks like …/feedback/1a2b3c4d-….");
  let product: GuestProduct;
  try {
    product = await productInfo(token, "link");
  } catch (e) {
    throw e instanceof ApiError && e.status === 404 ? new Error("That link isn't working: the product's team may have switched it off. Ask them for the current one.") : e;
  }
  await rememberProduct(product.token, url);
  return product;
}

export async function rememberProduct(token: string, url: string | undefined): Promise<void> {
  const host = siteHost(url);
  const products = ((await chrome.storage.local.get(PRODUCTS_KEY))[PRODUCTS_KEY] as Record<string, string> | undefined) ?? {};
  if (host) products[host] = token;
  await chrome.storage.local.set({ [PRODUCTS_KEY]: products, [LAST_KEY]: token });
}

export async function forgetProduct(url: string | undefined): Promise<void> {
  const host = siteHost(url);
  const products = ((await chrome.storage.local.get(PRODUCTS_KEY))[PRODUCTS_KEY] as Record<string, string> | undefined) ?? {};
  if (host) delete products[host];
  await chrome.storage.local.set({ [PRODUCTS_KEY]: products });
  await chrome.storage.local.remove(LAST_KEY);
}

export interface GuestDraftBody {
  type: GuestReportType;
  roughDescription?: string;
  form: { title?: string; description?: string };
  answers?: { question: string; answer: string }[];
  pageUrl?: string;
  browserLog?: string;
  images?: { mimeType: "image/jpeg"; data: string }[];
}
export interface GuestDraft {
  title: string;
  description: string;
  followUpQuestions: string[];
  imagesIgnored: boolean;
}

export function draftReport(token: string, body: GuestDraftBody): Promise<GuestDraft> {
  return publicCall<GuestDraft>("POST", `/${token}/draft`, body, 120_000);
}

export interface GuestReport {
  type: GuestReportType;
  title: string;
  description: string;
  profile: GuestProfile;
  images: Blob[]; // PNG/JPEG/WebP, 5 MB each at most
}

export interface SentGuestReport {
  id: string;
  ticketCode?: string;
  ticketSecret?: string;
}

export async function sendReport(token: string, r: GuestReport): Promise<SentGuestReport> {
  const form = new FormData();
  form.append("type", r.type);
  form.append("title", r.title);
  form.append("description", r.description);
  form.append("submitterName", r.profile.name);
  form.append("submitterEmail", r.profile.email);
  if (r.profile.phone) form.append("submitterPhone", r.profile.phone);
  form.append("source", "extension");
  r.images.slice(0, 5).forEach((b, i) => form.append("images", b, `screenshot-${i + 1}.${b.type === "image/png" ? "png" : "jpg"}`));
  const res = await publicCall<SentGuestReport>("POST", `/${token}`, form, 120_000);
  if (res.ticketSecret) await rememberGuestTicket({ id: res.id, ticketSecret: res.ticketSecret });
  return res;
}

// ── Customer's own tickets inside the extension ──────────────────────────────

export interface SavedGuestTicket {
  id: string;
  ticketSecret: string;
}

export type GuestTicketStatus = "received" | "in_progress" | "resolved";

export interface GuestTicket {
  id: string;
  ticketNumber: number;
  ticketCode: string;
  projectName: string | null;
  clientCompanyName: string | null;
  type: GuestReportType;
  title: string;
  status: GuestTicketStatus;
  note: string | null;
  feedbackToken: string | null;
  rating: number | null;
  createdAt: string;
  updatedAt: string;
  // Set locally when loaded from a saved extension receipt, so replies &
  // ratings prove ownership with that receipt instead of an email code.
  ticketSecret?: string;
}

export interface GuestCommentAttachment {
  url: string;
  name: string | null;
  mimeType: string | null;
  bytes: number | null;
}

export interface GuestComment {
  id: string;
  feedbackId: string;
  parentId: string | null;
  authorType: "staff" | "submitter";
  authorName: string;
  body: string;
  attachments: GuestCommentAttachment[];
  createdAt: string;
}

export interface GuestEmailSession {
  email: string;
  code: string;
}

export type GuestTicketProof = { ticketSecret: string } | GuestEmailSession;

export async function getSavedGuestTickets(): Promise<SavedGuestTicket[]> {
  return ((await chrome.storage.local.get(TICKETS_KEY))[TICKETS_KEY] as SavedGuestTicket[] | undefined) ?? [];
}

export async function rememberGuestTicket(entry: SavedGuestTicket): Promise<void> {
  const existing = await getSavedGuestTickets();
  const next = [entry, ...existing.filter((t) => t.id !== entry.id)].slice(0, 100);
  await chrome.storage.local.set({ [TICKETS_KEY]: next });
}

export async function getGuestEmailSession(): Promise<GuestEmailSession | null> {
  return ((await chrome.storage.local.get(EMAIL_CODE_KEY))[EMAIL_CODE_KEY] as GuestEmailSession | undefined) ?? null;
}

export async function setGuestEmailSession(session: GuestEmailSession | null): Promise<void> {
  if (session) await chrome.storage.local.set({ [EMAIL_CODE_KEY]: session });
  else await chrome.storage.local.remove(EMAIL_CODE_KEY);
}

export async function listSavedGuestTickets(): Promise<GuestTicket[]> {
  const saved = await getSavedGuestTickets();
  if (!saved.length) return [];
  const secretById = new Map(saved.map((s) => [s.id, s.ticketSecret]));
  const list = await publicCall<GuestTicket[]>("POST", "/extension/my-tickets", { tickets: saved });
  return list.map((t) => ({ ...t, ticketSecret: secretById.get(t.id) }));
}

export function requestGuestTicketsCode(email: string): Promise<null> {
  return publicCall<null>("POST", "/my-tickets/code", { email });
}

export function listGuestTicketsByCode(email: string, code: string): Promise<GuestTicket[]> {
  return publicCall<GuestTicket[]>("POST", "/my-tickets", { email, code });
}

export function listGuestTicketComments(ticketId: string, proof: GuestTicketProof): Promise<GuestComment[]> {
  return publicCall<GuestComment[]>("POST", `/${ticketId}/comments/view`, proof);
}

export function addGuestTicketComment(
  ticketId: string,
  proof: GuestTicketProof,
  body: string,
  files: File[] = []
): Promise<GuestComment> {
  const form = new FormData();
  if ("ticketSecret" in proof) {
    form.append("ticketSecret", proof.ticketSecret);
  } else {
    form.append("email", proof.email);
    form.append("code", proof.code);
  }
  form.append("body", body);
  files.slice(0, 5).forEach((f) => form.append("attachments", f, f.name));
  return publicCall<GuestComment>("POST", `/${ticketId}/comments`, form, 120_000);
}

export function rateGuestTicket(ticketId: string, proof: GuestTicketProof, rating: number): Promise<GuestTicket> {
  return publicCall<GuestTicket>("POST", `/${ticketId}/rating`, { ...proof, rating });
}

// Opens the side panel directly onto the customer's "My tickets" view. Must be
// called synchronously inside a user click so chrome.sidePanel.open succeeds.
export function openGuestTicketsPanel(windowId: number, ticketId?: string): Promise<void> {
  const opening = chrome.sidePanel.open({ windowId });
  void chrome.storage.session.set({
    [GUEST_VIEW_KEY]: { view: "tickets", ticketId, at: Date.now() },
  });
  return opening;
}
