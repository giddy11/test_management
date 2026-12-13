// lib/myWorkStatus.spec.ts — the My work status menu and bulk change, with Paused items.
// Run with:  npm test   (Vitest)
import { describe, expect, it } from "vitest"
import { bulkChoices, bulkPlan, isStatusEditable, statusChoices } from "./myWorkStatus"
import type { StatusAccess, WorkItem, WorkKind } from "@/types/myWork.types"

let seq = 0
const item = (kind: WorkKind, status: string, extra: Partial<WorkItem> = {}): WorkItem => ({
  kind,
  state: "open",
  id: `w${++seq}`,
  code: `X-${seq}`,
  title: `Item ${seq}`,
  status,
  statusAccess: "any",
  pausedFrom: null,
  projectId: "p1",
  projectName: "Project",
  createdAt: "2026-12-10T09:00:00.000Z",
  updatedAt: "2026-12-10T09:00:00.000Z",
  steps: null,
  dueDate: null,
  ...extra,
})

const bug = (status: string, pausedFrom: string | null = null, statusAccess: StatusAccess = "any") =>
  item("bug", status, { pausedFrom, statusAccess })
const request = (status: string, pausedFrom: string | null = null, statusAccess: StatusAccess = "any") =>
  item("feature_request", status, { pausedFrom, statusAccess })
const ticket = (status: string, pausedFrom: string | null = null, statusAccess: StatusAccess = "any") =>
  item("ticket", status, { pausedFrom, statusAccess })

const allowed = (w: WorkItem) => statusChoices(w)?.filter((c) => c.allowed).map((c) => c.value)

describe("a single item's menu", () => {
  it("offers Paused for a bug still being worked, and greys it out once fixed", () => {
    expect(allowed(bug("In Progress"))).toContain("Paused")
    expect(allowed(bug("Open"))).toContain("Paused")
    expect(allowed(bug("Fixed"))).not.toContain("Paused")
  })

  it("lists Paused among a bug's choices, with a label", () => {
    const paused = statusChoices(bug("In Progress"))?.find((c) => c.value === "Paused")
    expect(paused).toMatchObject({ value: "Paused", label: "Paused", allowed: true })
  })

  it("offers a paused bug only the status it was paused from, or later", () => {
    expect(allowed(bug("Paused", "In Progress"))).toEqual(["In Progress", "Paused", "Fixed", "Verified", "Closed"])
    expect(allowed(bug("Paused", "Open"))).toEqual(["Open", "In Progress", "Paused", "Fixed", "Verified", "Closed"])
  })

  it("doesn't offer Reopened to a bug paused before it was fixed", () => {
    expect(allowed(bug("Paused", "In Progress"))).not.toContain("Reopened")
  })

  it("offers Paused for a request still being worked, and not once it waits on review", () => {
    expect(allowed(request("planned"))).toContain("paused")
    expect(allowed(request("in_progress"))).toContain("paused")
    expect(allowed(request("ready_for_review"))).not.toContain("paused")
  })

  it("offers a paused request the stage it was paused from, later stages, and rejected", () => {
    expect(allowed(request("paused", "planned"))).toEqual(["planned", "in_progress", "paused", "ready_for_review", "done", "rejected"])
  })

  it("offers Paused for a ticket still being worked, and not once resolved", () => {
    expect(allowed(ticket("acknowledged"))).toContain("paused")
    expect(allowed(ticket("investigating"))).toContain("paused")
    expect(allowed(ticket("resolved"))).not.toContain("paused")
  })

  it("offers a paused ticket the stage it was paused from, or the next one", () => {
    expect(allowed(ticket("paused", "acknowledged"))).toEqual(["acknowledged", "assigned", "paused"])
    expect(allowed(ticket("paused", "investigating"))).toEqual(["investigating", "paused", "resolved"])
  })

  it("labels the ticket's Paused choice and keeps it after the working stages", () => {
    const values = statusChoices(ticket("logged"))?.map((c) => c.value)
    expect(values).toEqual(["logged", "acknowledged", "assigned", "investigating", "paused", "resolved", "closed"])
    expect(statusChoices(ticket("logged"))?.find((c) => c.value === "paused")?.label).toBe("Paused")
  })

  it("still leaves a closed ticket without a menu", () => {
    expect(statusChoices(ticket("closed"))).toBeNull()
  })

  it("only lets an assignee who hands work back for review move it to the review status, never Paused", () => {
    expect(allowed(bug("In Progress", null, "review"))).toEqual(["In Progress", "Fixed"])
    expect(allowed(request("in_progress", null, "review"))).toEqual(["in_progress", "ready_for_review"])
  })

  it("gives no menu to an item whose status isn't changed from the list, paused or not", () => {
    expect(statusChoices(bug("Paused", "Open", null))).toBeNull()
    expect(isStatusEditable(bug("Paused", "Open", null))).toBe(false)
    expect(isStatusEditable(bug("Paused", "Open"))).toBe(true)
    expect(isStatusEditable(ticket("paused", "logged"))).toBe(true)
  })
})

describe("a bulk change", () => {
  const working = bug("In Progress")
  const held = bug("Paused", "In Progress")
  const fixed = bug("Fixed")
  const selection = [working, held, fixed]

  it("pauses only what is still being worked", () => {
    const plan = bulkPlan(selection, "Paused")
    expect(plan.movable).toEqual([working])
    expect(plan.skipped).toEqual([held, fixed])
  })

  it("resumes a paused item where it was, and leaves the one already there", () => {
    const plan = bulkPlan(selection, "In Progress")
    expect(plan.movable).toEqual([held])
    expect(plan.skipped).toEqual([working, fixed])
  })

  it("won't resume a paused item earlier than where it was paused from", () => {
    expect(bulkPlan(selection, "Open").movable).toEqual([])
    expect(bulkPlan([held], "Open").skipped).toEqual([held])
  })

  it("moves a paused item forward with the rest", () => {
    expect(bulkPlan(selection, "Verified").movable).toEqual(selection)
    expect(bulkPlan(selection, "Fixed").movable).toEqual([working, held])
  })

  it("counts, for each status, how many of a mixed selection could move there", () => {
    const counts = Object.fromEntries(bulkChoices(selection).map((c) => [c.value, c.count]))
    expect(counts).toEqual({ Open: 0, "In Progress": 1, Paused: 1, Fixed: 2, Verified: 3, Closed: 3, Reopened: 1 })
  })

  it("treats tickets the same way", () => {
    const acknowledged = ticket("acknowledged")
    const onHold = ticket("paused", "acknowledged")
    const resolved = ticket("resolved")
    expect(bulkPlan([acknowledged, onHold, resolved], "paused").movable).toEqual([acknowledged])
    expect(bulkPlan([acknowledged, onHold, resolved], "assigned").movable).toEqual([acknowledged, onHold])
    expect(bulkPlan([acknowledged, onHold, resolved], "acknowledged").movable).toEqual([onHold])
  })

  it("treats feature requests the same way", () => {
    const building = request("in_progress")
    const onHold = request("paused", "planned")
    const waiting = request("ready_for_review")
    expect(bulkPlan([building, onHold, waiting], "paused").movable).toEqual([building])
    expect(bulkPlan([building, onHold, waiting], "planned").movable).toEqual([onHold])
    expect(bulkPlan([building, onHold, waiting], "done").movable).toEqual([building, onHold, waiting])
  })
})
