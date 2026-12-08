// modules/project/tests/projectPulse.spec.ts
// Ranking and narrowing the projects list by each project's pulse
// (domain/projectPulse.ts), and the query params that drive it.
import { arrangeProjects, isQuiet, needsAttention, overviewOf, type PulsedProject } from "../domain/projectPulse";
import { EMPTY_PULSE, type ProjectPulse } from "../repositories/project.repository";
import { fetchProjectsSchema } from "../validators/project.schema";

const NOW = new Date("2026-12-08T12:00:00Z").getTime();
const daysAgo = (n: number) => new Date(NOW - n * 24 * 60 * 60 * 1000);

function project(id: string, pulse: Partial<ProjectPulse> = {}, createdDaysAgo = 100, name = id): PulsedProject {
  return { id, name, createdAt: daysAgo(createdDaysAgo), pulse: { ...EMPTY_PULSE, ...pulse } };
}

const ids = (list: PulsedProject[]) => list.map((p) => p.id);

describe("needsAttention", () => {
  it("is a critical open bug or a ticket nobody acknowledged", () => {
    expect(needsAttention({ ...EMPTY_PULSE, criticalBugs: 1 })).toBe(true);
    expect(needsAttention({ ...EMPTY_PULSE, newTickets: 2 })).toBe(true);
    expect(needsAttention({ ...EMPTY_PULSE, openBugs: 9, openTickets: 4, openRequests: 3 })).toBe(false);
  });
});

describe("isQuiet", () => {
  it("goes by the last activity, else when the project was made", () => {
    expect(isQuiet(project("a", { lastActivityAt: daysAgo(15) }), NOW)).toBe(true);
    expect(isQuiet(project("b", { lastActivityAt: daysAgo(2) }), NOW)).toBe(false);
    expect(isQuiet(project("new", {}, 3), NOW)).toBe(false);
    expect(isQuiet(project("old", {}, 30), NOW)).toBe(true);
  });
});

describe("arrangeProjects", () => {
  const calm = project("calm", { openBugs: 1, lastActivityAt: daysAgo(1) }, 50, "Bravo");
  const fire = project("fire", { criticalBugs: 1, openBugs: 1, lastActivityAt: daysAgo(5) }, 40, "alpha");
  const inbox = project("inbox", { newTickets: 3, openTickets: 3, lastActivityAt: daysAgo(3) }, 10, "Charlie");
  const asleep = project("asleep", { lastActivityAt: daysAgo(60) }, 5, "delta");
  const all = [calm, fire, inbox, asleep];

  it("puts critical bugs, then new tickets, first when sorting by attention", () => {
    expect(ids(arrangeProjects(all, { sort: "attention", show: "all" }, NOW))).toEqual(["fire", "inbox", "calm", "asleep"]);
  });

  it("sorts by latest activity, by name ignoring case, and by newest", () => {
    expect(ids(arrangeProjects(all, { sort: "activity", show: "all" }, NOW))).toEqual(["calm", "inbox", "fire", "asleep"]);
    expect(ids(arrangeProjects(all, { sort: "name", show: "all" }, NOW))).toEqual(["fire", "calm", "inbox", "asleep"]);
    expect(ids(arrangeProjects(all, { sort: "newest", show: "all" }, NOW))).toEqual(["asleep", "inbox", "fire", "calm"]);
  });

  it("narrows to projects needing attention, or quiet ones", () => {
    expect(ids(arrangeProjects(all, { sort: "newest", show: "attention" }, NOW))).toEqual(["inbox", "fire"]);
    expect(ids(arrangeProjects(all, { sort: "newest", show: "quiet" }, NOW))).toEqual(["asleep"]);
  });

  it("lists pinned projects first, in the order pinned, still within the filter", () => {
    expect(ids(arrangeProjects(all, { sort: "attention", show: "all", pinned: ["asleep", "calm"] }, NOW))).toEqual([
      "asleep",
      "calm",
      "fire",
      "inbox",
    ]);
    expect(ids(arrangeProjects(all, { sort: "attention", show: "attention", pinned: ["calm"] }, NOW))).toEqual([
      "fire",
      "inbox",
    ]);
  });

  it("sums the whole portfolio", () => {
    expect(overviewOf(all, NOW)).toMatchObject({
      projects: 4,
      attention: 2,
      quiet: 1,
      openBugs: 2,
      criticalBugs: 1,
      newTickets: 3,
      openTickets: 3,
    });
  });
});

describe("fetchProjectsSchema", () => {
  const parse = (query: Record<string, string>) => fetchProjectsSchema.parse({ query }).query;

  it("defaults to newest, everything, nothing pinned", () => {
    expect(parse({})).toMatchObject({ sort: "newest", show: "all", pinned: [] });
  });

  it("keeps only well-formed pinned ids", () => {
    const id = "6f1c2a3e-1b2c-4d5e-8f90-123456789abc";
    expect(parse({ pinned: `${id},nope,` }).pinned).toEqual([id]);
  });

  it("rejects an unknown sort", () => {
    expect(() => parse({ sort: "random" })).toThrow();
  });
});
