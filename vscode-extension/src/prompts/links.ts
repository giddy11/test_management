// src/prompts/links.ts — "Link existing": the project's bugs, feature requests
// and tickets, so a prompt can start from one of them without leaving the
// generator. Picking one builds the same source the bug, feature and ticket
// views build, with what the agents found earlier (the bug agent's
// investigation, the Feature Fit analysis, the ticket diagnosis) when there is
// something recorded.
//
// No VS Code imports: it talks to ServiceDesk4u through the narrow `LinkApi`,
// so it is tested with a fake.
import type { BugCheckRow, BugItem, FeatureAssessmentRow, FeatureItem, LatestBugCheck, LatestFeatureAssessment, LatestTicketDiagnosis, ServiceDesk4uClient, TicketDiagnosisRow, TicketItem } from "../api/servicedesk4uClient";
import { bugFindings, bugSource, featureAnalysis, featureSource, ticketDiagnosis, ticketSource, type StoredBugReport } from "./sources";
import type { PromptSource } from "./types";

export type LinkKind = "bug" | "feature" | "ticket";

export const LINK_KINDS: { id: LinkKind; label: string }[] = [
  { id: "bug", label: "Bugs" },
  { id: "feature", label: "Features" },
  { id: "ticket", label: "Tickets" },
];

// One row in the picker.
export interface LinkItem {
  id: string;
  code: string; // BF-014
  title: string;
  status: string; // "Open", "Under review" …
  meta: string; // "Major", "3 upvotes", "Bug · high"
  // What an agent already found, when it has run: "Investigated", "Analysed", "Diagnosed".
  findings: string | null;
  open: boolean; // still being worked on: listed first
}

export type LinkApi = Pick<
  ServiceDesk4uClient,
  | "listBugs"
  | "latestBugChecks"
  | "bugCheckHistory"
  | "listFeatureRequests"
  | "latestFeatureAssessments"
  | "featureAssessmentHistory"
  | "listTickets"
  | "latestTicketDiagnoses"
  | "ticketDiagnosisHistory"
>;

const MAX_ITEMS = 500;
const TTL_MS = 60_000;

const BUG_OPEN = new Set(["Open", "In Progress", "Reopened"]);
const FEATURE_OPEN = new Set(["new", "under_review", "planned", "in_progress"]);
const TICKET_OPEN = new Set(["logged", "acknowledged", "assigned", "investigating"]);
const TICKET_TYPE: Record<string, string> = { bug: "Bug", feature_request: "Feature request", complaint: "Complaint" };

const words = (s: string) => {
  const t = s.replace(/_/g, " ").trim();
  return t ? t[0].toUpperCase() + t.slice(1) : t;
};
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const byRecent = (a: { createdAt: string }, b: { createdAt: string }) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0);

type Raw = { kind: "bug"; at: number; items: BugItem[]; marks: Set<string> } | { kind: "feature"; at: number; items: FeatureItem[]; marks: Set<string> } | { kind: "ticket"; at: number; items: TicketItem[]; marks: Set<string> };

export class PromptLinks {
  private readonly cache = new Map<string, Raw>();

  // `api` is looked up on every call: it is null when signed out, and a new
  // client is made as the tokens refresh.
  constructor(
    private readonly api: () => Promise<LinkApi | null>,
    private readonly now: () => number = Date.now
  ) {}

  clear(): void {
    this.cache.clear();
  }

  private async need(): Promise<LinkApi> {
    const api = await this.api();
    if (!api) throw new Error("Sign in to ServiceDesk4u first.");
    return api;
  }

  private async raw(kind: LinkKind, projectId: string, force: boolean): Promise<Raw> {
    const key = `${projectId}:${kind}`;
    const hit = this.cache.get(key);
    if (hit && !force && this.now() - hit.at < TTL_MS) return hit;
    const api = await this.need();
    // An older server may not have the "latest" lists: the picker still works, just without the marks.
    const soft = <T>(p: Promise<T[]>) => p.catch(() => [] as T[]);
    let fresh: Raw;
    if (kind === "bug") {
      const [items, checks] = await Promise.all([api.listBugs(projectId, MAX_ITEMS), soft<LatestBugCheck>(api.latestBugChecks(projectId))]);
      fresh = { kind, at: this.now(), items, marks: new Set(checks.map((c) => c.bugId)) };
    } else if (kind === "feature") {
      const [items, latest] = await Promise.all([api.listFeatureRequests(projectId, MAX_ITEMS), soft<LatestFeatureAssessment>(api.latestFeatureAssessments(projectId))]);
      fresh = { kind, at: this.now(), items, marks: new Set(latest.map((l) => l.featureRequestId)) };
    } else {
      const [items, latest] = await Promise.all([api.listTickets(projectId, MAX_ITEMS), soft<LatestTicketDiagnosis>(api.latestTicketDiagnoses(projectId))]);
      fresh = { kind, at: this.now(), items, marks: new Set(latest.map((l) => l.feedbackId)) };
    }
    this.cache.set(key, fresh);
    return fresh;
  }

  // The rows for the picker: what is still being worked on first, newest first.
  async list(kind: LinkKind, projectId: string, force = false): Promise<LinkItem[]> {
    const raw = await this.raw(kind, projectId, force);
    let rows: (LinkItem & { createdAt: string })[];
    if (raw.kind === "bug") {
      rows = raw.items.map((b) => ({ id: b.id, code: b.referenceCode, title: b.title, status: b.status, meta: `${b.severity} severity`, findings: raw.marks.has(b.id) ? "Investigated" : null, open: BUG_OPEN.has(b.status), createdAt: b.createdAt }));
    } else if (raw.kind === "feature") {
      rows = raw.items.map((f) => ({ id: f.id, code: f.referenceCode, title: f.title, status: words(f.status), meta: f.upvoteCount === 1 ? "1 upvote" : `${f.upvoteCount} upvotes`, findings: raw.marks.has(f.id) ? "Analysed" : null, open: FEATURE_OPEN.has(f.status), createdAt: f.createdAt }));
    } else {
      rows = raw.items.map((t) => ({
        id: t.id,
        code: t.ticketCode,
        title: t.title,
        status: words(t.status),
        meta: [TICKET_TYPE[t.type] ?? words(t.type), t.severity ? `${t.severity} severity` : ""].filter(Boolean).join(" · "),
        findings: raw.marks.has(t.id) ? "Diagnosed" : null,
        open: TICKET_OPEN.has(t.status),
        createdAt: t.createdAt,
      }));
    }
    rows.sort((a, b) => Number(b.open) - Number(a.open) || byRecent(a, b));
    return rows.map(({ createdAt: _createdAt, ...item }) => item);
  }

  // The prompt source for one pick: the item itself and what was found about it
  // earlier. When the earlier findings can't be loaded the prompt is still built,
  // and the note says so.
  async source(kind: LinkKind, projectId: string, id: string): Promise<PromptSource> {
    const raw = await this.raw(kind, projectId, false);
    const api = await this.need();
    const notes: string[] = [];
    const attempt = async <T>(what: string, load: () => Promise<T[]>): Promise<T[]> => {
      try {
        return await load();
      } catch (e) {
        notes.push(`Couldn't load ${what} (${message(e)}). The prompt has the details only.`);
        return [];
      }
    };

    if (raw.kind === "bug") {
      const bug = raw.items.find((b) => b.id === id);
      if (!bug) throw new Error("That bug isn't in the list any more. Reload the list and try again.");
      const rows = await attempt<BugCheckRow>("what the bug agent found", () => api.bugCheckHistory(id, 30));
      const { investigation, failures } = bugFindings(rows.map((r) => r.report as StoredBugReport));
      if (!investigation && !notes.length) notes.push("The bug agent hasn't investigated this bug yet. Use Investigate in Bug reports to add what it finds.");
      return { ...bugSource({ bug, investigation, failures }), notes };
    }
    if (raw.kind === "feature") {
      const feature = raw.items.find((f) => f.id === id);
      if (!feature) throw new Error("That feature request isn't in the list any more. Reload the list and try again.");
      const rows = await attempt<FeatureAssessmentRow>("the Feature Fit analysis", () => api.featureAssessmentHistory(id, 5));
      const analysis = featureAnalysis(rows);
      if (!analysis && !notes.length) notes.push("This feature hasn't been analysed yet. Use Analyse in Feature requests to add the plan and the fit.");
      return { ...featureSource({ feature, analysis }), notes };
    }
    const ticket = raw.items.find((t) => t.id === id);
    if (!ticket) throw new Error("That ticket isn't in the list any more. Reload the list and try again.");
    const rows = await attempt<TicketDiagnosisRow>("the ticket diagnosis", () => api.ticketDiagnosisHistory(id, 5));
    const diagnosis = ticketDiagnosis(rows);
    if (!diagnosis && !notes.length) notes.push("This ticket hasn't been diagnosed yet. Use Diagnose in Tickets to add what the agent finds in your code.");
    return { ...ticketSource({ ticket, diagnosis }), notes };
  }
}
