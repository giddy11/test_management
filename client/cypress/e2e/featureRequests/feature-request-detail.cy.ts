import { listMeta, ok } from "../../support/api"

const PROJECT_ID = "e2e-proj-1"
const FR_ID = "e2e-fr-1"
const FR_URL = `/projects/${PROJECT_ID}/feature-requests/${FR_ID}`

// The fixture request was submitted by "user" (e2e-user-0001), so logging in as
// "user" is the submitter; pass a different id to be someone else on the project.
// reportersChangeStatus: the organisation's Roles & access setting.
function openFeatureRequest(role: "admin" | "user", userOverrides?: Record<string, unknown>, reportersChangeStatus = true) {
  cy.login(role, userOverrides)
  cy.interceptApi("GET", "/access/settings", { body: ok({ reportersChangeStatus, updatedAt: null }) }, "accessSettings")
  cy.fixture("projects/list").then((projects) => {
    cy.interceptApi(
      "GET",
      `/projects/${PROJECT_ID}`,
      {
        body: ok({
          ...projects[0],
          // The status dialog's assignee picker is scoped to these — "Ada Admin"
          // (in team/users but not a member here) must never appear in it.
          members: [
            { id: "e2e-user-0001", name: "Uche Tester", email: "uche.tester@example.com", role: "member" },
            { id: "e2e-user-0002", name: "Bola Runner", email: "bola.runner@example.com", role: "team_lead" },
          ],
        }),
      },
      "project"
    )
  })
  cy.fixture("featureRequests/list").then((requests) => {
    cy.interceptApi("GET", `/feature-requests/${FR_ID}`, { body: ok(requests[0]) }, "request")
  })
  cy.interceptApi("GET", `/feature-requests/${FR_ID}/attachments`, { body: ok([]) }, "attachments")
  // The comment thread's @mention autocomplete loads users — the status
  // dialog's assignee picker uses the project's own members (stubbed above).
  cy.fixture("team/users").then((users) => {
    cy.interceptApi("GET", "/users", { body: ok(users, listMeta(users.length)) }, "users")
  })
  // The edit dialog's "Module" picker loads suites.
  cy.fixture("testmgmt/suites").then((suites) => {
    cy.interceptApi("GET", "/test-suites", { body: ok(suites, listMeta(suites.length)) }, "suites")
  })
  cy.interceptApi(
    "GET",
    `/feature-requests/${FR_ID}/history`,
    {
      body: ok([
        { status: "new", enteredAt: "2026-07-14T09:00:00.000Z" },
        { status: "under_review", enteredAt: "2026-07-15T10:30:00.000Z" },
      ]),
    },
    "history"
  )
  cy.visit(FR_URL)
  cy.wait("@request")
}

describe("Feature request detail (admin)", () => {
  beforeEach(() => openFeatureRequest("admin"))

  it("shows the status timeline with time spent in each status", () => {
    cy.contains("Status timeline").should("be.visible")
    cy.dataCy("timeline-entry").should("have.length", 2)
    cy.dataCy("timeline-entry").first().should("contain", "New").and("contain", "1d 1h")
    cy.dataCy("timeline-entry").last().should("contain", "Under Review").and("contain", "so far")
  })

  it("shows no running clock once the request is done", () => {
    cy.interceptApi(
      "GET",
      `/feature-requests/${FR_ID}/history`,
      {
        body: ok([
          { status: "new", enteredAt: "2026-07-14T09:00:00.000Z" },
          { status: "done", enteredAt: "2026-07-16T09:00:00.000Z" },
        ]),
      },
      "doneHistory"
    )
    cy.visit(FR_URL)
    cy.wait("@doneHistory")

    cy.dataCy("timeline-entry").last().should("contain", "Done").and("not.contain", "so far")
  })

  it("renders the request with status and submitter", () => {
    cy.contains("Back to Apollo").should("be.visible")
    cy.dataCy("project-badge").should("contain", "Apollo")
    cy.contains("h1", "Dark mode for reports").should("be.visible")
    cy.contains("Under Review").should("be.visible")
    cy.contains("Submitted by Uche Tester").should("be.visible")
    cy.contains("Exported reports should respect the dark theme.").should("be.visible")
  })

  it("moves the request to a new status with a team response", () => {
    cy.fixture("featureRequests/list").then((requests) => {
      cy.interceptApi(
        "PATCH",
        `/feature-requests/${FR_ID}`,
        { body: ok({ ...requests[0], status: "planned", adminResponse: "Scheduled for Q3." }) },
        "updateStatus"
      )
    })

    cy.dataCy("fr-update-status").click()
    cy.contains("Update status").should("be.visible")
    cy.selectDropdown('[data-cy="fr-status"]', "Planned")
    cy.get("#adminResponse").type("Scheduled for Q3.")
    cy.dataCy("fr-status-save").click()

    cy.wait("@updateStatus").its("request.body").should("deep.equal", {
      status: "planned",
      adminResponse: "Scheduled for Q3.",
      assignedToId: null,
    })
    cy.contains("Feature request updated").should("be.visible")
  })

  it("requires an assignee for an Under Review request, then only offers project members", () => {
    // The fixture request is already Under Review, with no assignee.
    cy.dataCy("fr-update-status").click()
    cy.contains("Update status").should("be.visible")

    cy.contains("Under Review requests must be assigned to someone.").should("be.visible")
    cy.dataCy("fr-status-save").should("be.disabled")

    // Only this project's members are offered — not every user in the company.
    cy.dataCy("fr-assignee").click()
    cy.contains('[role="option"]', "Bola Runner").should("be.visible")
    cy.contains('[role="option"]', "Ada Admin").should("not.exist")
    cy.contains('[role="option"]', "Bola Runner").click()

    cy.fixture("featureRequests/list").then((requests) => {
      cy.interceptApi(
        "PATCH",
        `/feature-requests/${FR_ID}`,
        { body: ok({ ...requests[0], assignedTo: { id: "e2e-user-0002", name: "Bola Runner" } }) },
        "assignRequest"
      )
    })
    cy.dataCy("fr-status-save").should("not.be.disabled").click()

    cy.wait("@assignRequest").its("request.body").should("deep.equal", {
      status: "under_review",
      adminResponse: null,
      assignedToId: "e2e-user-0002",
    })
  })

  it("only offers the current status and later ones — no going back", () => {
    // The fixture request is Under Review.
    cy.dataCy("fr-update-status").click()
    cy.dataCy("fr-status").click()

    cy.contains('[role="option"]', "New").should("have.attr", "aria-disabled", "true")
    cy.contains('[role="option"]', "Under Review").should("not.have.attr", "aria-disabled", "true")
    cy.contains('[role="option"]', "Planned").should("not.have.attr", "aria-disabled", "true")
    cy.contains('[role="option"]', "In Progress").should("not.have.attr", "aria-disabled", "true")
    cy.contains('[role="option"]', "Done").should("not.have.attr", "aria-disabled", "true")
    cy.contains('[role="option"]', "Rejected").should("not.have.attr", "aria-disabled", "true")
  })

  it("locks the status once the request is done", () => {
    cy.fixture("featureRequests/list").then((requests) => {
      cy.interceptApi("GET", `/feature-requests/${FR_ID}`, { body: ok({ ...requests[0], status: "done" }) }, "doneRequest")
    })
    cy.visit(FR_URL)
    cy.wait("@doneRequest")

    cy.dataCy("fr-update-status").click()
    cy.contains("Done is final").should("be.visible")
    cy.dataCy("fr-status").click()
    cy.contains('[role="option"]', "In Progress").should("have.attr", "aria-disabled", "true")
    cy.contains('[role="option"]', "Rejected").should("have.attr", "aria-disabled", "true")
    cy.contains('[role="option"]', "Done").should("not.have.attr", "aria-disabled", "true")
  })

  describe("a rejected request", () => {
    beforeEach(() => {
      cy.fixture("featureRequests/list").then((requests) => {
        cy.interceptApi(
          "GET",
          `/feature-requests/${FR_ID}`,
          { body: ok({ ...requests[0], status: "rejected", assignedTo: null }) },
          "rejectedRequest"
        )
      })
      cy.visit(FR_URL)
      cy.wait("@rejectedRequest")
      cy.dataCy("fr-update-status").click()
    })

    it("can be reopened — every stage but Done is offered, and the dialog says how", () => {
      cy.contains("reopen it by picking a stage").should("be.visible")
      cy.dataCy("fr-status").click()
      cy.contains('[role="option"]', "New").should("not.have.attr", "aria-disabled", "true")
      cy.contains('[role="option"]', "Under Review").should("not.have.attr", "aria-disabled", "true")
      cy.contains('[role="option"]', "In Progress").should("not.have.attr", "aria-disabled", "true")
      cy.contains('[role="option"]', "Ready For Review").should("not.have.attr", "aria-disabled", "true")
      cy.contains('[role="option"]', "Done").should("have.attr", "aria-disabled", "true")
    })

    it("offers the assignee picker once it is reopened, and saves both together", () => {
      cy.dataCy("fr-assignee").should("not.exist")
      cy.interceptApi(
        "PATCH",
        `/feature-requests/${FR_ID}`,
        { body: ok({ id: FR_ID, status: "under_review" }) },
        "reopenRequest"
      )

      cy.selectDropdown('[data-cy="fr-status"]', "Under Review")
      cy.dataCy("fr-assignee").should("be.visible")
      // Under Review needs someone on it, so saving is blocked until one is picked.
      cy.dataCy("fr-status-save").should("be.disabled")
      cy.selectDropdown('[data-cy="fr-assignee"]', "Bola Runner")
      cy.dataCy("fr-status-save").should("not.be.disabled").click()

      cy.wait("@reopenRequest").its("request.body").should("deep.include", {
        status: "under_review",
        assignedToId: "e2e-user-0002",
      })
      cy.contains("Feature request updated").should("be.visible")
    })
  })

  it("edits the write-up and sends only the content fields", () => {
    cy.fixture("featureRequests/list").then((requests) => {
      cy.interceptApi(
        "PATCH",
        `/feature-requests/${FR_ID}`,
        { body: ok({ ...requests[0], title: "Dark mode for exported reports", category: null }) },
        "editRequest"
      )
    })

    cy.dataCy("fr-edit").click()
    cy.contains("Edit feature request").should("be.visible")
    // Prefilled from the request; status/response/assignee aren't editable here.
    cy.get("#title").should("have.value", "Dark mode for reports")
    cy.get('[role="dialog"]').within(() => {
      cy.contains("Status").should("not.exist")
      cy.contains("Response").should("not.exist")
    })

    cy.get("#title").clear().type("Dark mode for exported reports")
    cy.get("#category").clear()
    cy.dataCy("feature-request-submit").click()

    cy.wait("@editRequest").its("request.body").should("deep.equal", {
      title: "Dark mode for exported reports",
      description: "Exported reports should respect the dark theme.",
      category: null,
      module: "Authentication",
      referenceLinks: [],
    })
    cy.contains("Feature request updated").should("be.visible")
  })

  describe("once the request is In Progress or later", () => {
    const LOCKED: string[] = ["in_progress", "done", "rejected"]
    LOCKED.forEach((status) => {
      it(`locks editing the write-up while the request is ${status}`, () => {
        cy.fixture("featureRequests/list").then((requests) => {
          cy.interceptApi("GET", `/feature-requests/${FR_ID}`, { body: ok({ ...requests[0], status }) }, "movedOnRequest")
        })
        cy.visit(FR_URL)
        cy.wait("@movedOnRequest")

        cy.dataCy("fr-edit").should("be.visible").and("be.disabled")
        cy.dataCy("fr-edit-wrapper")
          .should("have.attr", "title")
          .and("contain", "can no longer be edited")
        // Triage is untouched — the team can still move the request along.
        cy.dataCy("fr-update-status").should("be.visible").and("not.be.disabled")
      })
    })
  })

  it("keeps the edit button enabled while the request is Under Review", () => {
    // The fixture request is Under Review.
    cy.dataCy("fr-edit").should("not.be.disabled")
    cy.dataCy("fr-edit-wrapper").should("not.have.attr", "title")
  })

  it("deletes the request and returns to the project", () => {
    cy.interceptApi("DELETE", `/feature-requests/${FR_ID}`, { body: ok(null) }, "deleteRequest")
    cy.fixture("dashboard/overview").then((overview) => {
      cy.interceptApi("GET", "/dashboard/overview", { body: ok(overview) }, "overview")
    })
    cy.interceptApi("GET", "/test-suites", { body: ok([], listMeta(0)) }, "suites")

    cy.dataCy("fr-delete").click()
    cy.contains("Delete feature request").should("be.visible")
    cy.dataCy("confirm-ok").click()

    cy.wait("@deleteRequest")
    cy.contains("Feature request deleted").should("be.visible")
    cy.location("pathname").should("eq", `/projects/${PROJECT_ID}`)
  })
})

describe("Feature request detail (submitter, not a team lead)", () => {
  it("can fix their own write-up and move its status, but not triage or delete it", () => {
    openFeatureRequest("user")
    cy.dataCy("fr-edit").should("be.visible")
    cy.dataCy("fr-delete").should("not.exist")

    cy.fixture("featureRequests/list").then((requests) => {
      cy.interceptApi("PATCH", `/feature-requests/${FR_ID}`, { body: ok({ ...requests[0], status: "planned" }) }, "updateStatus")
    })
    cy.dataCy("fr-update-status").click()
    cy.dataCy("fr-status-only").should("be.visible")
    cy.selectDropdown('[data-cy="fr-status"]', "Planned")
    // Only the status is theirs to change.
    cy.dataCy("fr-assignee").should("be.disabled")
    cy.get("#priority").should("be.disabled")
    cy.get("#adminResponse").should("be.disabled")
    cy.dataCy("fr-status-save").click()

    cy.wait("@updateStatus").its("request.body").should("deep.equal", { status: "planned" })
    cy.contains("Feature request updated").should("be.visible")
  })

  it("can't move the status when the organisation has turned that off", () => {
    openFeatureRequest("user", undefined, false)
    cy.wait("@accessSettings")
    cy.dataCy("fr-edit").should("be.visible")
    cy.dataCy("fr-update-status").should("not.exist")
  })

  it("can't edit their own write-up once the request has moved on", () => {
    cy.login("user")
    cy.fixture("projects/list").then((projects) => {
      cy.interceptApi("GET", `/projects/${PROJECT_ID}`, { body: ok({ ...projects[0], members: [] }) }, "project")
    })
    cy.fixture("featureRequests/list").then((requests) => {
      cy.interceptApi(
        "GET",
        `/feature-requests/${FR_ID}`,
        { body: ok({ ...requests[0], status: "in_progress" }) },
        "request"
      )
    })
    cy.interceptApi("GET", `/feature-requests/${FR_ID}/attachments`, { body: ok([]) }, "attachments")
    cy.interceptApi("GET", `/feature-requests/${FR_ID}/history`, { body: ok([]) }, "history")
    cy.visit(FR_URL)
    cy.wait("@request")

    // The submitter still sees the button — but it no longer works.
    cy.dataCy("fr-edit").should("be.disabled")
  })

  it("can't edit a request someone else submitted", () => {
    openFeatureRequest("user", { id: "e2e-user-9999", name: "Someone Else" })
    cy.contains("h1", "Dark mode for reports").should("be.visible")
    cy.dataCy("fr-edit").should("not.exist")
    cy.dataCy("fr-update-status").should("not.exist")
  })
})
