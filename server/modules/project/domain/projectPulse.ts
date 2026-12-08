// modules/project/domain/projectPulse.ts
// How the projects list ranks and narrows projects by their pulse (open work
// and last activity, see ProjectRepository.pulses). Pure, so it is tested on
// its own; ProjectService.fetchProjects applies it.
import type { ProjectPulse } from "../repositories/project.repository";

export type ProjectSort = "attention" | "activity" | "name" | "newest";
export type ProjectShow = "all" | "attention" | "quiet";

// No activity for this long and a project counts as quiet.
export const QUIET_DAYS = 14;

export interface PulsedProject {
  id: string;
  name: string;
  createdAt: Date;
  pulse: ProjectPulse;
}

// The figures across every project the viewer can see, for the strip above
// the list and the counts on its filters.
export interface ProjectsOverview {
  projects: number;
  attention: number;
  quiet: number;
  openBugs: number;
  criticalBugs: number;
  myBugs: number;
  openTickets: number;
  newTickets: number;
  openRequests: number;
  runsInProgress: number;
}

// Something nobody has picked up yet: a critical bug still open, or a ticket
// nobody has acknowledged.
export function needsAttention(p: ProjectPulse): boolean {
  return p.criticalBugs > 0 || p.newTickets > 0;
}

// The last time anything happened, or when the project was made.
export function lastActive(p: PulsedProject): number {
  return new Date(p.pulse.lastActivityAt ?? p.createdAt).getTime();
}

export function isQuiet(p: PulsedProject, now = Date.now()): boolean {
  return now - lastActive(p) > QUIET_DAYS * 24 * 60 * 60 * 1000;
}

// Higher is more pressing: critical bugs, then unacknowledged tickets, then
// the rest of the open work.
export function attentionScore(p: ProjectPulse): number {
  return (
    p.criticalBugs * 1000 +
    p.newTickets * 100 +
    p.openBugs * 3 +
    p.openTickets * 2 +
    p.openRequests +
    p.runsInProgress
  );
}

export function overviewOf<T extends PulsedProject>(projects: T[], now = Date.now()): ProjectsOverview {
  const o: ProjectsOverview = {
    projects: projects.length,
    attention: 0,
    quiet: 0,
    openBugs: 0,
    criticalBugs: 0,
    myBugs: 0,
    openTickets: 0,
    newTickets: 0,
    openRequests: 0,
    runsInProgress: 0,
  };
  for (const p of projects) {
    if (needsAttention(p.pulse)) o.attention++;
    if (isQuiet(p, now)) o.quiet++;
    o.openBugs += p.pulse.openBugs;
    o.criticalBugs += p.pulse.criticalBugs;
    o.myBugs += p.pulse.myBugs;
    o.openTickets += p.pulse.openTickets;
    o.newTickets += p.pulse.newTickets;
    o.openRequests += p.pulse.openRequests;
    o.runsInProgress += p.pulse.runsInProgress;
  }
  return o;
}

// Narrow, then order; pinned projects (in the order given) come first.
export function arrangeProjects<T extends PulsedProject>(
  projects: T[],
  { sort, show, pinned = [] }: { sort: ProjectSort; show: ProjectShow; pinned?: string[] },
  now = Date.now()
): T[] {
  const shown = projects.filter((p) =>
    show === "attention" ? needsAttention(p.pulse) : show === "quiet" ? isQuiet(p, now) : true
  );
  const byNewest = (a: T, b: T) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  const byActivity = (a: T, b: T) => lastActive(b) - lastActive(a) || byNewest(a, b);
  const compare: Record<ProjectSort, (a: T, b: T) => number> = {
    newest: byNewest,
    activity: byActivity,
    name: (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || byNewest(a, b),
    attention: (a, b) => attentionScore(b.pulse) - attentionScore(a.pulse) || byActivity(a, b),
  };
  const sorted = [...shown].sort(compare[sort]);
  if (!pinned.length) return sorted;
  const rank = new Map(pinned.map((id, i) => [id, i]));
  return [
    ...sorted.filter((p) => rank.has(p.id)).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!),
    ...sorted.filter((p) => !rank.has(p.id)),
  ];
}
