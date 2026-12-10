// modules/project/dto/project.dto.ts
import type { Project } from "../entities/project.entity";

interface MemberResponse {
  id: string;
  name: string;
  email: string;
  // WhatsApp number (E.164), so a teammate can be messaged from a bug, feature
  // request or ticket. Same audience as the team list, which already returns it.
  phoneNumber: string | null;
  role: string;
}

export function toProjectResponse(project: Project | null) {
  if (!project) return null;
  return {
    id: project.id,
    name: project.name,
    description: project.description ?? null,
    ownerId: project.ownerId,
    members: Array.isArray(project.memberships)
      ? project.memberships.reduce<MemberResponse[]>((acc, m) => {
          const u = m.user as
            | { id: string; firstName: string; lastName: string | null; email: string; phoneNumber?: string | null }
            | undefined;
          if (u) {
            acc.push({
              id: u.id,
              name: [u.firstName, u.lastName].filter(Boolean).join(" "),
              email: u.email,
              phoneNumber: u.phoneNumber ?? null,
              role: m.role,
            });
          }
          return acc;
        }, [])
      : undefined,
    suiteCount: project.suiteCount ?? 0,
    // Only on the projects list (undefined elsewhere); null = no guides the viewer can see.
    guideSummary: project.guideSummary,
    // Only on the projects list: open work per area and the last activity.
    pulse: project.pulse,
    // The underlying token is permanent once minted (see setFeedbackLink /
    // setWidgetLink) — only surface it while its feature is actually enabled,
    // so the UI's enabled/disabled state still reads straight off this field.
    feedbackToken: project.feedbackEnabled ? (project.feedbackToken ?? null) : null,
    // Customers may report from the browser extension (needs the form on).
    extensionReports: Boolean(project.feedbackEnabled && project.extensionReportsEnabled),
    liveChatToken: project.liveChatEnabled ? (project.liveChatToken ?? null) : null,
    supportWhatsappNumber: project.supportWhatsappNumber ?? null,
    // Where the project lives; the extensions match the page or repo to these.
    sites: project.sites ?? [],
    repositories: project.repositories ?? [],
    canManage: project.canManage ?? false,
    createdAt: project.createdAt,
  };
}
