import { ok } from "../../support/api"

function signInThroughForm() {
  cy.fixture("users/user").then((user) => {
    const tokens = { accessToken: "e2e-access-token", refreshToken: "e2e-refresh-token", expiresIn: 900 }
    cy.interceptApi("POST", "/auth/login", { body: ok({ user, tokens }) }, "login")
    cy.interceptApi("GET", "/auth/me", { body: ok(user) }, "me")
  })
  cy.dataCy("login-email").type("uche.tester@example.com")
  cy.dataCy("login-password").type("CorrectHorse1")
  cy.dataCy("login-submit").click()
  cy.wait("@login")
}

describe("Session and route protection", () => {
  it("redirects unauthenticated visitors from a protected route to /login", () => {
    cy.visit("/dashboard")
    cy.location("pathname").should("eq", "/login")
  })

  it("returns to the requested link after signing in", () => {
    cy.stubLayout()
    cy.stubDashboard()
    cy.visit("/projects?shared=1")
    cy.location("pathname").should("eq", "/login")

    signInThroughForm()

    cy.location("pathname").should("eq", "/projects")
    cy.location("search").should("eq", "?shared=1")
  })

  it("keeps the link through a password reset", () => {
    cy.stubLayout()
    cy.stubDashboard()
    cy.interceptApi("POST", "/auth/forgot-password", { body: ok(null) }, "forgot")
    cy.interceptApi("POST", "/auth/reset-password", { body: ok(null) }, "reset")
    cy.visit("/projects?shared=1")

    cy.contains("a", "Forgot password?").click()
    cy.dataCy("forgot-email").type("uche.tester@example.com")
    cy.dataCy("forgot-submit").click()
    cy.location("pathname").should("eq", "/reset-password")
    cy.get("#code").type("123456")
    cy.get("#newPassword").type("BrandNewPass1")
    cy.dataCy("reset-submit").click()
    cy.location("pathname").should("eq", "/login")

    signInThroughForm()

    cy.location("pathname").should("eq", "/projects")
    cy.location("search").should("eq", "?shared=1")
  })

  it("keeps the link after a look at the registration page", () => {
    cy.stubLayout()
    cy.stubDashboard()
    cy.visit("/projects?shared=1")

    cy.contains("a", "Create one").click()
    cy.location("pathname").should("eq", "/register")
    cy.contains("a", "Sign in").click()

    signInThroughForm()

    cy.location("pathname").should("eq", "/projects")
    cy.location("search").should("eq", "?shared=1")
  })

  it("returns to the requested link once the email is verified", () => {
    cy.login("user", { isEmailVerified: false })
    cy.stubDashboard()
    cy.fixture("users/user").then((user) => {
      cy.interceptApi("POST", "/auth/verify-email", { body: ok({ ...user, isEmailVerified: true }) }, "verify")
    })
    cy.visit("/projects?shared=1")
    cy.location("pathname").should("eq", "/verify-email")

    cy.get("#code").type("123456")
    cy.dataCy("verify-submit").click()

    cy.location("pathname").should("eq", "/projects")
    cy.location("search").should("eq", "?shared=1")
  })

  it("goes home, not to the previous page, when signing in after a logout", () => {
    cy.login("user")
    cy.stubDashboard()
    cy.visit("/projects")
    cy.wait("@me")
    cy.logout()
    cy.location("pathname").should("eq", "/login")

    signInThroughForm()

    cy.location("pathname").should("eq", "/dashboard")
  })

  it("shows nothing left over from the previous account", () => {
    cy.login("user")
    cy.stubDashboard()
    cy.interceptApi(
      "GET",
      "/site-banner/current",
      { body: ok({ message: "Only for the first account", isActive: true, expiresAt: null }) },
      "firstBanner"
    )
    cy.visit("/dashboard")
    cy.contains("Only for the first account").should("exist")

    cy.logout()
    cy.interceptApi("GET", "/site-banner/current", { body: ok(null) }, "secondBanner")
    signInThroughForm()

    cy.location("pathname").should("eq", "/dashboard")
    cy.wait("@secondBanner")
    cy.contains("Only for the first account").should("not.exist")
  })

  it("keeps the session across a page reload", () => {
    cy.login("user")
    cy.stubDashboard()
    cy.visit("/dashboard")
    cy.wait("@overview")
    cy.contains("Welcome back, Uche").should("be.visible")

    cy.reload()
    cy.location("pathname").should("eq", "/dashboard")
    cy.contains("Welcome back, Uche").should("be.visible")
  })

  it("sends users with an unverified email to /verify-email", () => {
    cy.login("user", { isEmailVerified: false })
    cy.stubDashboard()
    cy.visit("/dashboard")
    cy.location("pathname").should("eq", "/verify-email")
  })
})
