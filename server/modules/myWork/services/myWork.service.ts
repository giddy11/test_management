// modules/myWork/services/myWork.service.ts
// The signed-in person's own work: counts for the progress strip under the
// app header, and the list behind it (the My work page). Always the caller's
// own items; which sources count follows their permissions, so nobody is shown
// a number for something they couldn't open.
import {
  MyWorkRepository,
  type WorkItemRow,
  type WorkKind,
  type WorkScope,
  type WorkSide,
  type WorkState,
} from "../repositories/myWork.repository";
import { formatReference } from "../../serviceDesk/domain/lifecycle";
import { ServiceDeskService } from "../../serviceDesk/services/serviceDesk.service";
import { ProjectMemberRepository } from "../../project/repositories/projectMember.repository";
import type { Actor } from "../../../shared/types/actor";

const { can } = require("../../../shared/access/can");
const { seesAllProjects, isExternalSupporter } = require("../../../shared/access/scope");
const { formatReferenceCode } = require("../../../shared/utils/referenceCode");
const { buildMetaFromTotal } = require("../../../shared/pagination/paginate");
const { AccessSettingsService } = require("../../access/services/accessSettings.service");

export interface KindCounts {
  kind: WorkKind;
  open: number;
  waiting: number;
  done: number;
  // Put on hold: not counted in open or done. Only present for a kind that has
  // something paused, so a kind with nothing on hold keeps its three counts.
  paused?: number;
}

export interface WorkSummary {
  assigned: KindCounts[];
  reported: KindCounts[];
}

// What the person may do to an item's status from the list:
//   any     move it through its lifecycle (the item's own page would let them).
//   review  only hand it back for review: the assignee of a bug that isn't
//           theirs to lead, who may mark it Fixed (a request: Ready For Review).
//   null    nothing here. A testing guide's status is worked out from results, and
//           an IT request's steps each ask for a note, so both are done on their page.
export type StatusAccess = "any" | "review" | null;

export interface WorkItem {
  kind: WorkKind;
  state: WorkState;
  id: string;
  // The reference code ("BF-20261128-014", "SR-000123"); none for a testing guide.
  code: string | null;
  title: string;
  status: string;
  statusAccess: StatusAccess;
  // Where a Paused bug, feature request or ticket was paused from — the earliest
  // status it can resume at. Null for everything else.
  pausedFrom: string | null;
  projectId: string | null;
  projectName: string | null;
  createdAt: string;
  updatedAt: string;
  // Testing guides assigned to the person: their steps, done of total.
  steps: { done: number; total: number } | null;
  // Testing guides they wrote: the testers asked, finished of total.
  testers: { done: number; total: number } | null;
  dueDate: string | null;
}

const PREFIX: Record<Exclude<WorkKind, "it_request" | "guide">, string> = {
  ticket: "TKT",
  bug: "BF",
  feature_request: "FR",
};

function codeOf(row: WorkItemRow): string | null {
  if (row.number === null || row.kind === "guide") return null;
  return row.kind === "it_request"
    ? formatReference(row.number)
    : formatReferenceCode(PREFIX[row.kind], row.number, row.createdAt);
}

// Same order everywhere, so the strip doesn't reshuffle between refreshes.
const KIND_ORDER: WorkKind[] = ["guide", "ticket", "bug", "feature_request", "it_request"];

// Still the assignee's to finish (BugService / FeatureRequestService
// AWAITING_*_STATUSES): the only statuses they may hand back for review.
const BUG_AWAITING_FIX = new Set(["Open", "In Progress", "Reopened"]);
const FEATURE_REQUEST_AWAITING_WORK = new Set(["new", "under_review", "planned", "in_progress"]);

// What decides a status change, for the whole page of rows at once: whether the
// person leads every project (project.manageall), which projects they lead, and
// whether their organisation lets reporters move the status of their own report.
interface StatusRules {
  manageAll: boolean;
  leadProjectIds: ReadonlySet<string>;
  reportersMoveStatus: boolean;
}

// The same bar as the item's own page and the API behind it:
//   ticket           whoever leads its project, or an assignee (manageFeedback).
//   bug / request    whoever leads its project, or its reporter when the
//                    organisation allows it (manageBug / updateStatus); failing
//                    both, its assignee may only hand it back for review
//                    (submitForReview).
// The API still checks on every change; this decides what is offered.
function statusAccessOf(row: WorkItemRow, rules: StatusRules): StatusAccess {
  if (!row.projectId) return null;
  const leads = rules.manageAll || rules.leadProjectIds.has(row.projectId);
  switch (row.kind) {
    case "ticket":
      return leads || row.side === "assigned" ? "any" : null;
    case "bug":
    case "feature_request": {
      if (leads || (row.side === "reported" && rules.reportersMoveStatus)) return "any";
      const awaiting = row.kind === "bug" ? BUG_AWAITING_FIX : FEATURE_REQUEST_AWAITING_WORK;
      return row.side === "assigned" && awaiting.has(row.status) ? "review" : null;
    }
    default:
      return null;
  }
}

export class MyWorkService {
  static Instance = new MyWorkService();

  constructor(
    private readonly repo = MyWorkRepository.Instance,
    private readonly desk: Pick<ServiceDeskService, "isEnabled"> = ServiceDeskService.Instance,
    private readonly members: Pick<ProjectMemberRepository, "findLeadProjectIds"> = ProjectMemberRepository.Instance,
    private readonly access: { reportersCanChangeStatus(organizationId: string): Promise<boolean> } = AccessSettingsService.Instance
  ) {}

  // Looked up once for the page, and only for what the rows need: nothing for
  // someone who leads every project, nothing for kinds with no status change.
  private async statusRules(actor: Actor, rows: WorkItemRow[]): Promise<StatusRules> {
    const manageAll = Boolean(can(actor, "project.manageall"));
    const needsLeads = !manageAll && rows.some((r) => r.projectId && ["ticket", "bug", "feature_request"].includes(r.kind));
    const needsSetting =
      !manageAll &&
      actor.organizationId != null &&
      rows.some((r) => r.side === "reported" && (r.kind === "bug" || r.kind === "feature_request"));
    return {
      manageAll,
      leadProjectIds: needsLeads ? new Set(await this.members.findLeadProjectIds(actor.id)) : new Set<string>(),
      reportersMoveStatus: needsSetting ? await this.access.reportersCanChangeStatus(actor.organizationId!) : false,
    };
  }

  // What the person's permissions let them open. Null when they have no
  // organisation: nothing of theirs to count.
  scopeOf(actor: Actor): WorkScope | null {
    if (!actor.organizationId) return null;
    // IT requests are the product organisation's own module; a client
    // company's supporter is never part of it (see ServiceDeskService.orgOf).
    const inDesk = !isExternalSupporter(actor);
    return {
      userId: actor.id,
      organizationId: actor.organizationId,
      seesAllProjects: seesAllProjects(actor),
      sources: {
        // Tickets, bugs, feature requests and testing guides all live in projects.
        projectItems: can(actor, "project.read"),
        // Assigned IT requests are worked from IT's queue.
        itAssigned: inDesk && can(actor, "servicedesk.work"),
        itReported: inDesk && can(actor, "servicerequest.create"),
      },
    };
  }

  // scopeOf, minus IT requests while the organisation has that module off
  // (switched off, or not in its plan): its pages are closed then too.
  async scopeFor(actor: Actor): Promise<WorkScope | null> {
    const scope = this.scopeOf(actor);
    if (!scope) return null;
    const { itAssigned, itReported } = scope.sources;
    if ((itAssigned || itReported) && !(await this.desk.isEnabled(scope.organizationId))) {
      scope.sources = { ...scope.sources, itAssigned: false, itReported: false };
    }
    return scope;
  }

  async summary(actor: Actor): Promise<WorkSummary> {
    const scope = await this.scopeFor(actor);
    const empty: WorkSummary = { assigned: [], reported: [] };
    if (!scope) return empty;

    const rows = await this.repo.counts(scope);
    const bySide: Record<WorkSide, Map<WorkKind, KindCounts>> = { assigned: new Map(), reported: new Map() };
    for (const { side, kind, state, n } of rows) {
      const counts = bySide[side].get(kind) ?? { kind, open: 0, waiting: 0, done: 0 };
      counts[state] = (counts[state] ?? 0) + n;
      bySide[side].set(kind, counts);
    }
    const ordered = (m: Map<WorkKind, KindCounts>) =>
      KIND_ORDER.flatMap((k) => (m.has(k) ? [m.get(k)!] : []));
    return { assigned: ordered(bySide.assigned), reported: ordered(bySide.reported) };
  }

  async list(
    actor: Actor,
    q: { side: WorkSide; kind?: WorkKind; state?: WorkState; page: number; limit: number }
  ) {
    const scope = await this.scopeFor(actor);
    if (!scope) return { data: [] as WorkItem[], meta: buildMetaFromTotal(q.page, q.limit, 0) };

    const { rows, total } = await this.repo.list(scope, q);
    const rules = await this.statusRules(actor, rows);
    const data: WorkItem[] = rows.map((row) => ({
      kind: row.kind,
      state: row.state,
      id: row.id,
      code: codeOf(row),
      title: row.title,
      status: row.status,
      statusAccess: statusAccessOf(row, rules),
      pausedFrom: row.pausedFrom,
      projectId: row.projectId,
      projectName: row.projectName,
      createdAt: new Date(row.createdAt).toISOString(),
      updatedAt: new Date(row.touchedAt).toISOString(),
      steps: row.stepsTotal == null ? null : { done: row.stepsDone ?? 0, total: row.stepsTotal },
      testers: row.testersTotal == null ? null : { done: row.testersDone ?? 0, total: row.testersTotal },
      dueDate: row.dueDate,
    }));
    return { data, meta: buildMetaFromTotal(q.page, q.limit, total) };
  }
}
