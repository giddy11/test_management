export type ProjectMemberRole = "member" | "team_lead"

export interface ProjectMember {
  id: string
  name: string
  email: string
  /** WhatsApp number in international format; null when they haven't added one. */
  phoneNumber?: string | null
  role: ProjectMemberRole
}

export interface Project {
  id: string
  name: string
  description: string | null
  ownerId: string
  suiteCount: number
  members?: ProjectMember[]
  feedbackToken?: string | null
  // Customers may report from the ServiceDesk4u browser extension without an
  // account (only while the public form is on).
  extensionReports?: boolean
  liveChatToken?: string | null
  // E.164 format. What this project's "Contact support" WhatsApp widget
  // messages — null until the team lead sets one.
  supportWhatsappNumber?: string | null
  // Where the project lives, normalised by the server: websites
  // ("app.example.com", "*.example.com", "localhost:3000") and git
  // repositories ("github.com/acme/portal"). The extensions pick the project
  // from these. Empty = not set.
  sites?: string[]
  repositories?: string[]
  // Only populated by the list endpoint (GET /projects) — whether the viewer
  // may edit this project (team lead, or holds project.manageall).
  canManage?: boolean
  // Only populated by the list endpoint: the project's testing guides at a
  // glance. null = no guides the viewer can see.
  guideSummary?: ProjectGuideSummary | null
  // Only populated by the list endpoint: open work and the last activity.
  pulse?: ProjectPulse
  createdAt: string
}

// What is happening in a project right now. Counts follow the same "pending"
// rules as the project's tab counts; runs are the ones the viewer may see.
export interface ProjectPulse {
  openBugs: number
  criticalBugs: number // open and Critical
  myBugs: number // open and assigned to the viewer
  openTickets: number
  newTickets: number // logged, not acknowledged yet
  openRequests: number
  newRequests: number // not reviewed yet
  runsInProgress: number
  lastActivityAt: string | null
}

// Sums over every project the viewer can see (before the show filter), sent
// in the list's meta.overview.
export interface ProjectsOverview {
  projects: number
  attention: number // a critical bug open, or a ticket nobody acknowledged
  quiet: number // nothing happened for 14 days
  openBugs: number
  criticalBugs: number
  myBugs: number
  openTickets: number
  newTickets: number
  openRequests: number
  runsInProgress: number
}

export type ProjectSort = "attention" | "activity" | "name" | "newest"
export type ProjectShow = "all" | "attention" | "quiet"

// Step counts cover published guides; each step's state is its latest mark
// from anyone (passed, failing, retest once its bug is fixed, or untested).
export interface ProjectGuideSummary {
  published: number
  drafts: number // the drafts the viewer may see
  needsUpdate: number // published guides whose code changed since they were written
  assignedToMe: number // published guides the viewer was asked to test
  checks: number
  passed: number
  failing: number
  retest: number
  untested: number
  lastActivityAt: string | null
}

export interface ProjectMemberInput {
  userId: string
  role: ProjectMemberRole
}

export interface CreateProjectPayload {
  name: string
  description?: string
  members?: ProjectMemberInput[]
}

export interface UpdateProjectPayload {
  name?: string
  description?: string | null
  members?: ProjectMemberInput[]
  supportWhatsappNumber?: string | null
  sites?: string[]
  repositories?: string[]
}

export interface FetchProjectsParams {
  page?: number
  limit?: number
  search?: string
  sort?: ProjectSort
  show?: ProjectShow
  // Comma-separated project ids, listed first.
  pinned?: string
}
