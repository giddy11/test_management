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
import type { Actor } from "../../../shared/types/actor";

const { can } = require("../../../shared/access/can");
const { seesAllProjects, isExternalSupporter } = require("../../../shared/access/scope");
const { formatReferenceCode } = require("../../../shared/utils/referenceCode");
const { buildMetaFromTotal } = require("../../../shared/pagination/paginate");

export interface KindCounts {
  kind: WorkKind;
  open: number;
  waiting: number;
  done: number;
}

export interface WorkSummary {
  assigned: KindCounts[];
  reported: KindCounts[];
}

export interface WorkItem {
  kind: WorkKind;
  state: WorkState;
  id: string;
  // The reference code ("BF-20261128-014", "SR-000123"); none for a testing guide.
  code: string | null;
  title: string;
  status: string;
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

export class MyWorkService {
  static Instance = new MyWorkService();

  constructor(
    private readonly repo = MyWorkRepository.Instance,
    private readonly desk: Pick<ServiceDeskService, "isEnabled"> = ServiceDeskService.Instance
  ) {}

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
      counts[state] += n;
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
    const data: WorkItem[] = rows.map((row) => ({
      kind: row.kind,
      state: row.state,
      id: row.id,
      code: codeOf(row),
      title: row.title,
      status: row.status,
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
