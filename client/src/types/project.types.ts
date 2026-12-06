export type ProjectMemberRole = "member" | "team_lead"

export interface ProjectMember {
  id: string
  name: string
  email: string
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
  createdAt: string
}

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
}
