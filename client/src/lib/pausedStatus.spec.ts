// lib/pausedStatus.spec.ts — the Paused status on bugs, feature requests and tickets:
// where it can be entered from, and where a paused item can resume.
// Run with:  npm test   (Vitest). These helpers mirror the API's assertValidStatusTransition
// in bug.service.js, featureRequest.service.js and feedback.service.ts.
import { describe, expect, it } from "vitest"
import {
  BUG_STATUSES,
  FEATURE_REQUEST_STATUSES,
  bugStage,
  featureRequestStage,
  isBugPausable,
  isBugReportEditable,
  isBugStatusSelectable,
  isFeatureRequestAssignable,
  isFeatureRequestEditable,
  isFeatureRequestPausable,
  isFeatureRequestStatusSelectable,
  type BugStatus,
  type FeatureRequestStatus,
} from "./enums"
import {
  FEEDBACK_STATUSES,
  FEEDBACK_STATUS_LABELS,
  FEEDBACK_STATUS_OPTIONS,
  feedbackStage,
  isFeedbackPausable,
  isFeedbackStatusSelectable,
  nextFeedbackStage,
  type FeedbackStatus,
} from "@/types/feedback.types"

const bugsFrom = (current: BugStatus, pausedFrom?: BugStatus | null) =>
  BUG_STATUSES.filter((s) => isBugStatusSelectable(current, s, pausedFrom))
const requestsFrom = (current: FeatureRequestStatus, pausedFrom?: FeatureRequestStatus | null) =>
  FEATURE_REQUEST_STATUSES.filter((s) => isFeatureRequestStatusSelectable(current, s, pausedFrom))
const ticketsFrom = (current: FeedbackStatus, pausedFrom?: FeedbackStatus | null) =>
  FEEDBACK_STATUS_OPTIONS.filter((s) => isFeedbackStatusSelectable(current, s, pausedFrom))

describe("bugs", () => {
  it("lists Paused as a status, after In Progress", () => {
    expect(BUG_STATUSES.indexOf("Paused")).toBe(BUG_STATUSES.indexOf("In Progress") + 1)
  })

  it.each<BugStatus>(["Open", "In Progress", "Reopened"])("can be paused from %s", (from) => {
    expect(isBugPausable(from)).toBe(true)
    expect(isBugStatusSelectable(from, "Paused")).toBe(true)
  })

  it.each<BugStatus>(["Fixed", "Verified", "Closed", "Paused"])("can't be paused from %s", (from) => {
    expect(isBugPausable(from)).toBe(false)
  })

  it.each<BugStatus>(["Fixed", "Verified", "Closed"])("offers no Paused once %s", (from) => {
    expect(isBugStatusSelectable(from, "Paused")).toBe(false)
  })

  it("resumes where it was paused from, or later, never earlier", () => {
    expect(bugsFrom("Paused", "In Progress")).toEqual(["In Progress", "Paused", "Fixed", "Verified", "Closed"])
    expect(bugsFrom("Paused", "Open")).toEqual(["Open", "In Progress", "Paused", "Fixed", "Verified", "Closed"])
  })

  it("never resumes into Reopened unless it was paused from Reopened", () => {
    expect(isBugStatusSelectable("Paused", "Reopened", "Open")).toBe(false)
    expect(isBugStatusSelectable("Paused", "Reopened", "In Progress")).toBe(false)
    expect(isBugStatusSelectable("Paused", "Reopened", "Reopened")).toBe(true)
  })

  it("treats Reopened as sitting just before In Progress when resuming", () => {
    expect(bugsFrom("Paused", "Reopened")).toEqual(["In Progress", "Paused", "Fixed", "Verified", "Closed", "Reopened"])
    expect(isBugStatusSelectable("Paused", "Open", "Reopened")).toBe(false)
  })

  it("treats a paused bug with no recorded origin as paused from Open", () => {
    expect(bugStage("Paused")).toBe("Open")
    expect(bugStage("Paused", null)).toBe("Open")
    expect(isBugStatusSelectable("Paused", "Open")).toBe(true)
  })

  it("keeps the ordinary forward-only rules for everything that isn't paused", () => {
    expect(isBugStatusSelectable("In Progress", "Open")).toBe(false)
    expect(isBugStatusSelectable("Fixed", "Reopened")).toBe(true)
    expect(isBugStatusSelectable("Open", "Reopened")).toBe(false)
  })

  it("stands a paused bug at the status it was paused from", () => {
    expect(bugStage("Paused", "In Progress")).toBe("In Progress")
    expect(bugStage("Fixed", "Open")).toBe("Fixed")
  })

  it("keeps the report editable only if it was paused before work started", () => {
    expect(isBugReportEditable("Paused", "Open")).toBe(true)
    expect(isBugReportEditable("Paused", "Reopened")).toBe(true)
    expect(isBugReportEditable("Paused", "In Progress")).toBe(false)
  })
})

describe("feature requests", () => {
  it("lists paused as a status, after in_progress", () => {
    expect(FEATURE_REQUEST_STATUSES.indexOf("paused")).toBe(FEATURE_REQUEST_STATUSES.indexOf("in_progress") + 1)
  })

  it.each<FeatureRequestStatus>(["new", "under_review", "planned", "in_progress"])("can be paused from %s", (from) => {
    expect(isFeatureRequestPausable(from)).toBe(true)
    expect(isFeatureRequestStatusSelectable(from, "paused")).toBe(true)
  })

  it.each<FeatureRequestStatus>(["ready_for_review", "done", "rejected", "paused"])("can't be paused from %s", (from) => {
    expect(isFeatureRequestPausable(from)).toBe(false)
  })

  it.each<FeatureRequestStatus>(["ready_for_review", "done", "rejected"])("offers no paused once %s", (from) => {
    expect(isFeatureRequestStatusSelectable(from, "paused")).toBe(false)
  })

  it("resumes where it was paused from, or later — and can still be rejected", () => {
    expect(requestsFrom("paused", "planned")).toEqual(["planned", "in_progress", "paused", "ready_for_review", "done", "rejected"])
    expect(requestsFrom("paused", "new")).toEqual(FEATURE_REQUEST_STATUSES)
    expect(requestsFrom("paused", "in_progress")).toEqual(["in_progress", "paused", "ready_for_review", "done", "rejected"])
  })

  it("won't resume earlier than where it was paused from", () => {
    expect(isFeatureRequestStatusSelectable("paused", "new", "planned")).toBe(false)
    expect(isFeatureRequestStatusSelectable("paused", "under_review", "planned")).toBe(false)
  })

  it("treats a paused request with no recorded origin as paused from new", () => {
    expect(featureRequestStage("paused")).toBe("new")
    expect(featureRequestStage("paused", null)).toBe("new")
  })

  it("keeps the ordinary rules for everything that isn't paused", () => {
    expect(isFeatureRequestStatusSelectable("planned", "under_review")).toBe(false)
    expect(isFeatureRequestStatusSelectable("rejected", "done")).toBe(false)
    expect(isFeatureRequestStatusSelectable("done", "in_progress")).toBe(false)
  })

  it("only lets someone be assigned once the stage it was paused from allows it", () => {
    expect(isFeatureRequestAssignable("paused", "new")).toBe(false)
    expect(isFeatureRequestAssignable("paused", "under_review")).toBe(true)
    expect(isFeatureRequestAssignable("paused", "planned")).toBe(true)
  })

  it("keeps the write-up editable only if it was paused before work started", () => {
    expect(isFeatureRequestEditable("paused", "new")).toBe(true)
    expect(isFeatureRequestEditable("paused", "planned")).toBe(true)
    expect(isFeatureRequestEditable("paused", "in_progress")).toBe(false)
  })
})

describe("tickets", () => {
  it("keeps Paused out of the stage sequence but in the full list", () => {
    expect(FEEDBACK_STATUSES).not.toContain("paused")
    expect(FEEDBACK_STATUS_OPTIONS).toContain("paused")
    expect(FEEDBACK_STATUS_OPTIONS.filter((s) => s !== "paused")).toEqual(FEEDBACK_STATUSES)
    expect(FEEDBACK_STATUS_LABELS.paused).toBe("Paused")
  })

  it.each<FeedbackStatus>(["logged", "acknowledged", "assigned", "investigating"])("can be paused from %s", (from) => {
    expect(isFeedbackPausable(from)).toBe(true)
    expect(isFeedbackStatusSelectable(from, "paused")).toBe(true)
  })

  it.each<FeedbackStatus>(["resolved", "closed", "paused"])("can't be paused from %s", (from) => {
    expect(isFeedbackPausable(from)).toBe(false)
  })

  it.each<FeedbackStatus>(["resolved", "closed"])("offers no paused once %s", (from) => {
    expect(isFeedbackStatusSelectable(from, "paused")).toBe(false)
  })

  it("resumes at the stage it was paused from, or the very next one", () => {
    expect(ticketsFrom("paused", "acknowledged")).toEqual(["acknowledged", "assigned", "paused"])
    expect(ticketsFrom("paused", "investigating")).toEqual(["investigating", "paused", "resolved"])
    expect(ticketsFrom("paused", "logged")).toEqual(["logged", "acknowledged", "paused"])
  })

  it("won't skip a stage or go back when resuming", () => {
    expect(isFeedbackStatusSelectable("paused", "logged", "acknowledged")).toBe(false)
    expect(isFeedbackStatusSelectable("paused", "investigating", "acknowledged")).toBe(false)
    expect(isFeedbackStatusSelectable("paused", "closed", "acknowledged")).toBe(false)
  })

  it("has nothing to resume to past the last stage", () => {
    expect(nextFeedbackStage("closed")).toBeUndefined()
    expect(nextFeedbackStage("paused", "acknowledged")).toBe("assigned")
    expect(nextFeedbackStage("paused", "investigating")).toBe("resolved")
  })

  it("treats a paused ticket with no recorded origin as paused from logged", () => {
    expect(feedbackStage("paused")).toBe("logged")
    expect(feedbackStage("paused", null)).toBe("logged")
    expect(feedbackStage("assigned", "logged")).toBe("assigned")
  })

  it("keeps the ordinary one-stage-at-a-time rule for everything that isn't paused", () => {
    expect(ticketsFrom("logged")).toEqual(["logged", "acknowledged", "paused"])
    expect(isFeedbackStatusSelectable("logged", "investigating")).toBe(false)
  })
})
