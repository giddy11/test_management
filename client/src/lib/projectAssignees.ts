import type { User } from "@/types/auth.types"
import type { ProjectMember } from "@/types/project.types"

// Who can be picked as an assignee on a project: its members, plus the current
// user when they hold project.manageall. That permission makes them team lead of
// every project in the organisation without a membership row, and the API lets
// them take a bug, feature request or ticket on themselves — mirrors
// _assertAssigneeBelongsToProject on the server. Anyone else must be a member.
export function withSelfAssignable(
  members: ProjectMember[],
  self: Pick<User, "id" | "name" | "email"> | null | undefined,
  canManageAll: boolean
): ProjectMember[] {
  if (!self || !canManageAll || members.some((m) => m.id === self.id)) return members
  return [...members, { id: self.id, name: self.name, email: self.email, role: "team_lead" }]
}
