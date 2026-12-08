// modules/project/entities/project.entity.ts
import { EntitySchema } from "typeorm";
import type { ProjectMember } from "./projectMember.entity";

export interface Project {
  id: string;
  name: string;
  description: string | null;
  ownerId: string;
  organizationId: string | null;
  // The public feedback form's secret — minted once on first enable and kept
  // forever after (so disabling/re-enabling never orphans an embedded copy).
  // Whether the form actually resolves is feedbackEnabled, not this being set.
  feedbackToken: string | null;
  feedbackEnabled: boolean;
  // Whether the project's customers may report from the ServiceDesk4u browser
  // extension without an account (matched by its sites, or the form's link).
  // Only counts while feedbackEnabled.
  extensionReportsEnabled: boolean;
  // Same pair, for the embeddable live-chat widget.
  liveChatToken: string | null;
  liveChatEnabled: boolean;
  // E.164 format. The number this project's own "Contact support" WhatsApp
  // widget messages — set by the project's team lead (or project.manageall).
  // Null hides this project from the widget's "which product is this about?" picker.
  supportWhatsappNumber: string | null;
  // Where the project lives (domain/projectPlaces.ts): its websites
  // ("app.example.com", "*.example.com", "localhost:3000") and git
  // repositories ("github.com/acme/portal"), normalised. Empty = not set, and
  // nothing is checked.
  sites: string[];
  repositories: string[];
  createdAt: Date;
  deletedAt: Date | null;
  owner?: unknown;
  memberships?: ProjectMember[];
  // Attached by ProjectRepository.fetchPaginated — not a column.
  suiteCount?: number;
  // Attached by ProjectService.fetchProjects — not a column. Whether the
  // viewer may edit this project (team lead, or holds project.manageall) —
  // lets the Contact support widget offer to set a missing number inline
  // instead of sending the viewer to the project page.
  canManage?: boolean;
  // Attached by ProjectService.fetchProjects — not a column. The project's
  // testing guides at a glance (see ProjectRepository.guideSummaries).
  guideSummary?: import("../repositories/project.repository").ProjectGuideSummary | null;
  // Attached by ProjectService.fetchProjects — not a column. Open work and
  // the last activity (see ProjectRepository.pulses).
  pulse?: import("../repositories/project.repository").ProjectPulse;
}

const Project = new EntitySchema<Project>({
  name: "Project",
  tableName: "projects",
  columns: {
    id: {
      type: "uuid",
      primary: true,
      generated: "uuid",
    },
    name: {
      type: "varchar",
      length: 200,
    },
    description: {
      type: "text",
      nullable: true,
    },
    ownerId: {
      name: "owner_id",
      type: "uuid",
    },
    // Company that owns this project — all its members share access.
    organizationId: {
      name: "organization_id",
      type: "uuid",
      nullable: true,
    },
    // Permanent once minted; feedbackEnabled decides whether it resolves.
    feedbackToken: {
      name: "feedback_token",
      type: "uuid",
      nullable: true,
    },
    feedbackEnabled: {
      name: "feedback_enabled",
      type: "boolean",
      default: false,
    },
    extensionReportsEnabled: {
      name: "extension_reports_enabled",
      type: "boolean",
      default: false,
    },
    // Permanent once minted; liveChatEnabled decides whether it resolves.
    liveChatToken: {
      name: "live_chat_token",
      type: "uuid",
      nullable: true,
    },
    liveChatEnabled: {
      name: "live_chat_enabled",
      type: "boolean",
      default: false,
    },
    supportWhatsappNumber: {
      name: "support_whatsapp_number",
      type: "varchar",
      length: 20,
      nullable: true,
    },
    sites: {
      type: "text",
      array: true,
      default: () => "'{}'",
    },
    repositories: {
      type: "text",
      array: true,
      default: () => "'{}'",
    },
    createdAt: {
      name: "created_at",
      type: "timestamptz",
      createDate: true,
    },
    deletedAt: {
      name: "deleted_at",
      type: "timestamptz",
      deleteDate: true,
      nullable: true,
    },
  },
  relations: {
    owner: {
      type: "many-to-one",
      target: "User",
      joinColumn: { name: "owner_id" },
    },
    // Assigned users with a per-project role (member | team_lead).
    memberships: {
      type: "one-to-many",
      target: "ProjectMember",
      inverseSide: "project",
    },
  },
  indices: [
    { name: "idx_projects_name", columns: ["name"] },
    { name: "idx_projects_owner_id", columns: ["ownerId"] },
    { name: "idx_projects_org_created", columns: ["organizationId", "createdAt"] },
  ],
});

export { Project };
