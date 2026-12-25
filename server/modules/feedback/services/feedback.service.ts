// modules/feedback/services/feedback.service.ts
// External feedback: submitted unauthenticated through a project's public form
// (looked up by projects.feedback_token), then triaged in ServiceDesk4u. The
// submitter is emailed at every lifecycle stage.
import { randomUUID } from "crypto";
import { FeedbackRepository } from "../repositories/feedback.repository";
import { FeedbackStatusHistoryRepository } from "../repositories/feedbackStatusHistory.repository";
import { FeedbackSupportStatusHistoryRepository } from "../repositories/feedbackSupportStatusHistory.repository";
import { FeedbackLookupCodeRepository } from "../repositories/feedbackLookupCode.repository";
import { ProjectRepository } from "../../project/repositories/project.repository";
import { ProjectMemberRepository } from "../../project/repositories/projectMember.repository";
import { ProjectService } from "../../project/services/project.service";
import { ClientCompanyRepository } from "../../clientCompany/repositories/clientCompany.repository";
import {
  SubmitterTicketStatus,
  ticketCode,
  ticketLabel,
  toCompanyTicketResponse,
  toMyTicketResponse,
  toSubmitterStatus,
} from "../dto/feedback.dto";
import type { Actor } from "../../../shared/types/actor";
import type { Feedback } from "../entities/feedback.entity";
import type { Project } from "../../project/entities/project.entity";
import { siteMatches } from "../../project/domain/projectPlaces";
import { TicketDraftService } from "../../ai/services/ticketDraft.service";
import type { CustomerReportType } from "../../ai/domain/customerReportDraft";
import type { FollowUpAnswer } from "../../ai/domain/draftContext";
import { signTicketSecret, verifyTicketSecret } from "../domain/ticketSecret";

// Hosts that aren't one product's own: many people's computers and networks
// use the same ones, so the public site lookup never answers for them.
const SHARED_HOST = /^(localhost|127\.|0\.0\.0\.0|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|\.(localhost|test|local|internal)(:\d+)?$/i;

const { AuthRepository } = require("../../auth/repositories/auth.repository");
const { NotificationService } = require("../../notification/services/notification.service");
const { ActivityService } = require("../../activity/services/activity.service");
const { StorageService } = require("../../../shared/services/storage.service");
const { normaliseMimeType } = require("../../../shared/middleware/upload.middleware");
const {
  TestSuiteRepository,
} = require("../../testSuite/repositories/testSuite.repository");
const {
  sendFeedbackReceivedEmail,
  sendFeedbackStatusEmail,
  sendTicketLookupCodeEmail,
} = require("../../../shared/utils/mailer");
const { generateOtp, hashToken } = require("../../../shared/utils/password");
const { mapLimit, BULK_CONCURRENCY } = require("../../../shared/utils/mapLimit");
const { AppError } = require("../../../shared/errors/AppError");
const { can } = require("../../../shared/access/can");
const {
  isExternalSupporter,
  seesAllProjects,
} = require("../../../shared/access/scope");
const {
  UserRole,
  ProjectMemberRole,
  FeedbackStatus,
  FeedbackChannel,
  SupportStatus,
  ANONYMOUS_SUBMITTER,
} = require("../../../config/constants");
const { env } = require("../../../config/env");

// The lifecycle is strictly ordered — Object.freeze preserves declaration order.
// Paused is a side state rather than a stage, so it has no place in the sequence.
const FEEDBACK_STATUS_ORDER: string[] = Object.values<string>(FeedbackStatus).filter(
  (s) => s !== FeedbackStatus.PAUSED
);

const FEEDBACK_STATUS_LABELS: Record<string, string> = {
  [FeedbackStatus.LOGGED]: "Logged",
  [FeedbackStatus.ACKNOWLEDGED]: "Acknowledged",
  [FeedbackStatus.ASSIGNED]: "Assigned",
  [FeedbackStatus.INVESTIGATING]: "Investigating",
  [FeedbackStatus.RESOLVED]: "Resolved",
  [FeedbackStatus.CLOSED]: "Closed",
  [FeedbackStatus.PAUSED]: "Paused",
};

// A ticket can be put on hold from any stage still being worked. Once it is
// Resolved it is only waiting to be closed, which is not a hold.
const PAUSABLE_STATUSES = new Set<string>([
  FeedbackStatus.LOGGED,
  FeedbackStatus.ACKNOWLEDGED,
  FeedbackStatus.ASSIGNED,
  FeedbackStatus.INVESTIGATING,
]);

// Work can't be tracked against nobody — a ticket that is Assigned or being
// investigated must have someone on it, as with bugs and feature requests.
const ASSIGNEE_REQUIRED_STATUSES = new Set<string>([FeedbackStatus.ASSIGNED, FeedbackStatus.INVESTIGATING]);

// Only the current stage or the very next one may be selected — a submission
// can't jump ahead (or move backward) in the support workflow. Paused sits
// outside that sequence: it can be entered from a stage still being worked, and
// left again for the stage it was paused from (`pausedFrom`) or the one after it.
function assertValidStatusTransition(current: string, next: string, pausedFrom: string | null = null): void {
  if (current === next) return;
  if (next === FeedbackStatus.PAUSED) {
    if (!PAUSABLE_STATUSES.has(current)) {
      throw new AppError("Only a ticket that is still being worked on can be paused.", 422);
    }
    return;
  }
  // A paused ticket stands at the stage it was paused from.
  const stage = current === FeedbackStatus.PAUSED ? pausedFrom ?? FeedbackStatus.LOGGED : current;
  if (next === stage) return;
  const from = FEEDBACK_STATUS_ORDER.indexOf(stage);
  const to = FEEDBACK_STATUS_ORDER.indexOf(next);
  if (to !== from + 1) {
    const expected = FEEDBACK_STATUS_ORDER[from + 1];
    const message = expected
      ? current === FeedbackStatus.PAUSED
        ? `A paused ticket can resume at "${FEEDBACK_STATUS_LABELS[stage]}", where it was paused, or move on to "${FEEDBACK_STATUS_LABELS[expected]}".`
        : `Feedback must move through the workflow in order — the next stage from "${FEEDBACK_STATUS_LABELS[current]}" is "${FEEDBACK_STATUS_LABELS[expected]}".`
      : `Feedback is already at the final stage ("${FEEDBACK_STATUS_LABELS[current]}").`;
    throw new AppError(message, 422);
  }
}

// Copy for the submitter's stage emails. Keys = FeedbackStatus values.
const STATUS_EMAIL_COPY: Record<string, string> = {
  [FeedbackStatus.ACKNOWLEDGED]:
    "Your feedback has been acknowledged by the team and is in their queue.",
  [FeedbackStatus.ASSIGNED]:
    "Your feedback has been assigned to a team member who will work on it.",
  [FeedbackStatus.INVESTIGATING]: "The team is actively investigating your feedback.",
  [FeedbackStatus.RESOLVED]:
    "Your feedback has been resolved — reply in the conversation below if it isn't fixed.",
  [FeedbackStatus.CLOSED]: "Your feedback has been closed. Thank you for helping us improve!",
  [FeedbackStatus.PAUSED]:
    "Work on your feedback is on hold for now. We'll pick it back up and let you know when it moves again.",
};

export interface WhatsAppTicketInput {
  type: string;
  message: string;
  submitterName?: string;
  submitterEmail?: string;
  submitterPhone?: string | null;
  // The page the person was on when they wrote in — appended to the ticket's
  // description as context.
  pageUrl?: string | null;
}

// A multer upload (memory storage).
export type UploadedTicketFile = { buffer: Buffer; originalname: string; mimetype: string; size: number };

const TICKET_FILES_FOLDER = "testmate/feedback";

// The name to show for an uploaded file. multer reads names as latin1, which
// garbles anything beyond plain ASCII, so it's read back as the UTF-8 it was.
function displayFileName(originalName: string): string {
  const utf8 = Buffer.from(originalName, "latin1").toString("utf8");
  const name = (utf8.includes("\uFFFD") ? originalName : utf8).trim() || "file";
  if (name.length <= 255) return name;
  const ext = /\.[a-z0-9]{1,5}$/i.exec(name)?.[0] ?? "";
  return name.slice(0, 255 - ext.length) + ext;
}

// A short, plain version of the name for the storage address, which has a
// length limit of its own. Keeps the extension, so a download opens properly.
function storageFileName(fileName: string): string {
  const ext = /\.[a-z0-9]{1,5}$/i.exec(fileName)?.[0] ?? "";
  const base = fileName.slice(0, fileName.length - ext.length).replace(/[^a-z0-9_-]+/gi, "-").replace(/^-+|-+$/g, "");
  return `${base.slice(0, 60) || "file"}${ext}`;
}

// How many "My Tickets" lookup codes one email can have live at once. More
// than one, so a new request (another device, the My Tickets page, the
// widget) doesn't silently kill a code already in use; few enough that
// guessing any of them stays hopeless (6 digits, rate-limited attempts).
const MAX_LIVE_LOOKUP_CODES = 5;

// Fixed id of the auto-created "ServiceDesk4u Support" project — see
// FeedbackService.resolveServiceDesk4uSupportProject.
const SERVICEDESK4U_SUPPORT_PROJECT_ID = "7e570a7e-5a99-4c0b-8d1e-5e1f0a2c3d4e";

// A WhatsApp-widget ticket has no separate subject field — its title is the
// message's first line, cut to fit.
const WHATSAPP_TITLE_MAX = 80;

function titleFromMessage(message: string): string {
  const firstLine = message.trim().split(/\r?\n/)[0].trim();
  return firstLine.length > WHATSAPP_TITLE_MAX
    ? `${firstLine.slice(0, WHATSAPP_TITLE_MAX - 1).trimEnd()}…`
    : firstLine;
}

// The full message, then any extra context (company, page) under a divider.
function whatsAppDescription(message: string, context: (string | null)[]): string {
  const extra = context.filter(Boolean);
  return extra.length ? `${message.trim()}\n\n---\n${extra.join("\n")}` : message.trim();
}

export class FeedbackService {
  static Instance = new FeedbackService();

  feedbackRepo: FeedbackRepository;
  historyRepo: FeedbackStatusHistoryRepository;
  projectRepo: any;
  projectService: any;
  memberRepo: ProjectMemberRepository;
  authRepo: any;
  notificationService: any;
  lookupCodeRepo: any;

  constructor(
    feedbackRepo = FeedbackRepository.Instance,
    historyRepo = FeedbackStatusHistoryRepository.Instance,
    projectRepo = ProjectRepository.Instance,
    projectService = ProjectService.Instance,
    memberRepo = ProjectMemberRepository.Instance,
    authRepo = AuthRepository.Instance,
    notificationService = NotificationService.Instance,
    lookupCodeRepo = FeedbackLookupCodeRepository.Instance
  ) {
    this.feedbackRepo = feedbackRepo;
    this.historyRepo = historyRepo;
    this.projectRepo = projectRepo;
    this.projectService = projectService;
    this.memberRepo = memberRepo;
    this.authRepo = authRepo;
    this.notificationService = notificationService;
    this.lookupCodeRepo = lookupCodeRepo;
  }

  // ── Public form (unauthenticated) ───────────────────────────────────────────

  // A form token belongs either to the project itself (direct feedback to the
  // product team) or to one of its client companies (feedback routed to that
  // company's IT support queue first).
  private async resolveFormToken(token: string) {
    const project = await this.projectRepo.findByFeedbackToken(token);
    if (project) return { project, company: null as { id: string; name: string } | null };
    const company = await ClientCompanyRepository.Instance.findByFeedbackToken(token);
    if (company && !company.deletedAt) {
      const companyProject = await this.projectRepo.findById(company.projectId);
      if (companyProject && !companyProject.deletedAt) {
        return { project: companyProject, company };
      }
    }
    throw new AppError("This feedback form is not available", 404);
  }

  // The form page shows which product the feedback is for, and its suites so
  // the submitter can (optionally) point at the module their feedback concerns.
  async getPublicForm(token: string) {
    const { project, company } = await this.resolveFormToken(token);
    const suites = await TestSuiteRepository.Instance.findAllByProject(project.id);
    return {
      projectName: project.name,
      // Present for company-token forms — the page can show who'll triage it.
      clientCompanyName: company?.name ?? null,
      // Whether the browser extension may report here (and draft with AI).
      extensionReports: Boolean(project.extensionReportsEnabled),
      suites: suites.map((s: { id: string; name: string }) => ({ id: s.id, name: s.name })),
    };
  }

  // Creates the row and its first history entry for a public-form or
  // WhatsApp-widget submission.
  private async createFeedbackCore(
    project: Project,
    data: {
      type: string;
      channel?: string;
      title: string;
      description: string;
      suiteName?: string | null;
      submitterName: string;
      submitterEmail: string;
      submitterPhone?: string | null;
      clientCompanyId?: string | null;
      supportStatus?: string | null;
    }
  ): Promise<Feedback> {
    const fb = await this.feedbackRepo.create({
      projectId: project.id,
      clientCompanyId: data.clientCompanyId ?? null,
      supportStatus: data.supportStatus ?? null,
      type: data.type,
      channel: data.channel ?? FeedbackChannel.WEB_FORM,
      title: data.title,
      description: data.description,
      suiteName: data.suiteName ?? null,
      submitterName: data.submitterName,
      submitterEmail: data.submitterEmail,
      submitterPhone: data.submitterPhone ?? null,
      status: FeedbackStatus.LOGGED,
    });

    // The product owner's stage timeline starts at submission for direct items,
    // but only at escalation for company items (see FeedbackSupportService).
    // Company items get their own IT-tier timeline, starting at "logged".
    if (!data.clientCompanyId) {
      this.historyRepo
        .create({ feedbackId: fb.id, status: FeedbackStatus.LOGGED, enteredAt: fb.createdAt })
        .catch((e: Error) => console.error("[feedback] history entry failed:", e.message));
    } else {
      FeedbackSupportStatusHistoryRepository.Instance.create({
        feedbackId: fb.id,
        status: SupportStatus.LOGGED,
        enteredAt: fb.createdAt,
      }).catch((e: Error) =>
        console.error("[feedback] support history entry failed:", e.message)
      );
    }

    return fb;
  }

  // Alert the project's admins + members in-app and by email — direct
  // (product-team-facing) submissions only, never company-routed ones (those
  // notify the company's IT supporters instead, see resolveFormToken callers).
  // This is company-operational data, so superadmins are deliberately excluded.
  private notifyProjectTeamOfNewFeedback(project: Project, fb: Feedback, excludeUserId?: string): void {
    Promise.all([
      project.organizationId
        ? this.authRepo.findByRoleAndOrg(UserRole.ADMIN, project.organizationId)
        : Promise.resolve([]),
      this.memberRepo.findMemberUsers(project.id),
    ])
      .then(([orgAdmins, members]: any[]) => {
        const recipients = [
          ...new Map(
            [...orgAdmins, ...members]
              .filter((u: any) => u.id !== excludeUserId)
              .map((u: any) => [u.id, u])
          ).values(),
        ];
        if (recipients.length) {
          return this.notificationService.notifyNewFeedback(recipients, {
            feedbackId: fb.id,
            projectId: project.id,
            projectName: project.name,
            title: ticketLabel(fb),
            type: fb.type,
            submitterName: fb.submitterName,
            organizationId: project.organizationId,
          });
        }
      })
      .catch((e: Error) => console.error("[feedback] new-feedback notify failed:", e.message));
  }

  async submitPublic(
    token: string,
    data: {
      type: string;
      title: string;
      description: string;
      suiteName?: string;
      submitterName: string;
      submitterEmail: string;
      submitterPhone?: string;
      // "extension": sent from the browser extension's customer report.
      source?: "extension";
    },
    imageBuffers: Buffer[] = []
  ) {
    const { project, company } = await this.resolveFormToken(token);
    const { source, ...fields } = data;

    const fb = await this.createFeedbackCore(project, {
      ...fields,
      channel: source === "extension" && project.extensionReportsEnabled ? FeedbackChannel.EXTENSION : FeedbackChannel.WEB_FORM,
      clientCompanyId: company?.id ?? null,
      supportStatus: company ? SupportStatus.LOGGED : null,
    });

    // Screenshots (optional) — uploaded before the response so a submitter
    // never sees "success" while their images silently failed.
    if (imageBuffers.length > 0) {
      const uploads = await Promise.all(
        imageBuffers.map((buf) =>
          StorageService.Instance.uploadImage(buf, { folder: "testmate/feedback" })
        )
      );
      await this.feedbackRepo.addAttachments(
        fb.id,
        uploads.map((u: { url: string; publicId: string }) => ({
          url: u.url,
          publicId: u.publicId,
        }))
      );
    }

    // Confirmation to the (external) submitter — fire-and-forget.
    sendFeedbackReceivedEmail(
      fb.submitterEmail,
      fb.submitterName,
      project.name,
      ticketLabel(fb),
      project.organizationId
    ).catch((e: Error) => console.error("[feedback] received email failed:", e.message));

    const fromExtension = source === "extension" && Boolean(project.extensionReportsEnabled);
    const receipt = fromExtension
      ? { id: fb.id, ticketCode: ticketCode(fb), ticketSecret: signTicketSecret(fb.id, fb.submitterEmail) }
      : { id: fb.id };

    if (company) {
      // Company-token submission: alert that company's IT supporters only —
      // the product org hears about it if/when IT support escalates.
      const { FeedbackSupportService } = require("./feedbackSupport.service");
      FeedbackSupportService.Instance.notifyQueueItem(company, fb, project).catch((e: Error) =>
        console.error("[feedback] support-queue notify failed:", e.message)
      );
      return receipt;
    }

    this.notifyProjectTeamOfNewFeedback(project, fb);

    return receipt;
  }

  // ── WhatsApp widgets ────────────────────────────────────────────────────────
  // Both WhatsApp widgets (the embeddable one on a project's own site, and
  // ServiceDesk4u's own in-app one) log a ticket the moment the person presses
  // send, just before handing them off to wa.me — so whatever follows on
  // WhatsApp already has a ticket here, a reference to quote, and the usual
  // "received" email. We never see whether the WhatsApp message itself goes
  // out; that happens in the person's own WhatsApp app. Always a direct,
  // product-team-facing ticket — neither widget belongs to a client company.
  async submitViaWhatsApp(
    project: Project,
    data: WhatsAppTicketInput,
    extraContext: string[] = [],
    files: UploadedTicketFile[] = []
  ): Promise<{ id: string; ticketCode: string; savedFiles: number }> {
    const fb = await this.createFeedbackCore(project, {
      type: data.type,
      channel: FeedbackChannel.WHATSAPP,
      title: titleFromMessage(data.message),
      description: whatsAppDescription(data.message, [
        ...extraContext,
        data.pageUrl ? `Sent from: ${data.pageUrl}` : null,
      ]),
      submitterName: data.submitterName || ANONYMOUS_SUBMITTER,
      submitterEmail: data.submitterEmail ?? "",
      submitterPhone: data.submitterPhone ?? null,
    });

    // Before the reply, so the widget can say what was really saved.
    const savedFiles = await this.saveTicketFiles(fb.id, files);

    sendFeedbackReceivedEmail(
      fb.submitterEmail,
      fb.submitterName,
      project.name,
      ticketLabel(fb),
      project.organizationId
    ).catch((e: Error) => console.error("[feedback] received email failed:", e.message));

    this.notifyProjectTeamOfNewFeedback(project, fb);

    return { id: fb.id, ticketCode: ticketCode(fb), savedFiles };
  }

  // Stores the files sent with a WhatsApp-widget ticket and returns how many
  // made it. A file that can't be stored never costs the person their ticket:
  // the widget tells them to send that one in WhatsApp instead.
  private async saveTicketFiles(feedbackId: string, files: UploadedTicketFile[]): Promise<number> {
    if (files.length === 0) return 0;
    const results = await Promise.allSettled(
      files.map(async (file) => {
        const fileName = displayFileName(file.originalname);
        const mimeType: string = normaliseMimeType(file.originalname, file.mimetype);
        const stored = await StorageService.Instance.uploadFile(file.buffer, {
          folder: TICKET_FILES_FOLDER,
          fileName: storageFileName(fileName),
          mimeType,
        });
        return { url: stored.url, publicId: stored.publicId, fileName, mimeType, fileSizeBytes: file.size };
      })
    );
    const saved = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    for (const r of results) {
      if (r.status === "rejected") console.error("[feedback] ticket file upload failed:", r.reason?.message);
    }
    try {
      await this.feedbackRepo.addAttachments(feedbackId, saved);
      return saved.length;
    } catch (e) {
      console.error("[feedback] saving ticket files failed:", (e as Error).message);
      return 0;
    }
  }

  // The bytes of one of a ticket's own files, for staff to open in the web app:
  // the storage account can block public links to PDFs, so the server reads the
  // file (StorageService.readFile). Same access as seeing the ticket.
  async readAttachment(actor: Actor, id: string, attachmentId: string) {
    const fb = await this.getVisible(actor, id);
    const file = (fb.attachments ?? []).find((a) => a.id === attachmentId);
    if (!file) throw new AppError("Attachment not found", 404);
    const { buffer, mimeType } = await StorageService.Instance.readFile({
      url: file.url,
      publicId: file.publicId,
      // No recorded type means a public-form screenshot.
      mimeType: file.mimeType ?? "image/png",
    });
    return { buffer, mimeType, fileName: file.fileName ?? "screenshot.png" };
  }

  // ServiceDesk4u's own in-app widget: a signed-in user contacting ServiceDesk4u itself
  // rather than one of their projects. Tickets land in the "ServiceDesk4u Support"
  // project (see resolveServiceDesk4uSupportProject). Name, email and company come
  // from the account, never the request.
  async submitServiceDesk4uSupport(
    actor: Actor,
    data: { type: string; message: string; submitterPhone?: string; pageUrl?: string },
    files: UploadedTicketFile[] = []
  ): Promise<{ id: string; ticketCode: string; savedFiles: number }> {
    const project = await this.resolveServiceDesk4uSupportProject();
    const user = await this.authRepo.findUserById(actor.id);
    if (!user) throw new AppError("User not found", 404);

    return this.submitViaWhatsApp(
      project,
      {
        type: data.type,
        message: data.message,
        submitterName: [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email,
        submitterEmail: user.email,
        submitterPhone: data.submitterPhone ?? user.phoneNumber ?? null,
        pageUrl: data.pageUrl,
      },
      user.companyName ? [`Company: ${user.companyName}`] : [],
      files
    );
  }

  // The "ServiceDesk4u Support" project — nothing to configure: created on the
  // first in-app ticket under a fixed id, owned and led by the platform's
  // superadmin, in their organisation. So ServiceDesk4u's own team sees it in the
  // project list like any other project and is notified of new tickets the
  // usual way, while other organisations' admins never see it (projects are
  // org-scoped). If someone deletes it, the next ticket brings it back.
  private async resolveServiceDesk4uSupportProject(): Promise<Project> {
    const existing = await this.projectRepo.findById(SERVICEDESK4U_SUPPORT_PROJECT_ID);
    if (existing) return existing;

    const [owner] = await this.authRepo.findByRole(UserRole.SUPERADMIN);
    if (!owner) throw new AppError("Support tickets aren't available right now", 503);

    try {
      const project = await this.projectRepo.create({
        id: SERVICEDESK4U_SUPPORT_PROJECT_ID,
        name: "ServiceDesk4u Support",
        description: "Tickets from ServiceDesk4u's in-app WhatsApp support widget. Created automatically.",
        ownerId: owner.id,
        organizationId: owner.organizationId ?? null,
      });
      await this.memberRepo.setMembers(project.id, [
        { userId: owner.id, role: ProjectMemberRole.TEAM_LEAD },
      ]);
      return project;
    } catch {
      // The row exists already — a concurrent first ticket created it a moment
      // ago, or it was soft-deleted. Either way, bring it back and use it.
      await this.projectRepo.restore(SERVICEDESK4U_SUPPORT_PROJECT_ID);
      const project = await this.projectRepo.findById(SERVICEDESK4U_SUPPORT_PROJECT_ID);
      if (!project) throw new AppError("Support tickets aren't available right now", 503);
      return project;
    }
  }

  // A partner's own dashboard listing everything raised against its form —
  // same token as submitPublic, so no separate credential to manage. Reuses
  // fetchPaginated's existing clientCompanyId/projectId scoping (same query
  // the IT-support queue and admin triage list run), just through the
  // collapsed, submitter-safe DTO instead of the staff-facing one.
  async listPublicTickets(
    token: string,
    params: { page?: number; limit?: number; type?: string }
  ) {
    const { project, company } = await this.resolveFormToken(token);
    const result = await this.feedbackRepo.fetchPaginated({
      ...(company ? { clientCompanyId: company.id } : { projectId: project.id }),
      page: params.page,
      limit: params.limit,
      type: params.type,
    });
    return { data: result.data.map(toCompanyTicketResponse), meta: result.meta };
  }

  // ── Authenticated (project members/admins) ──────────────────────────────────

  async fetchFeedback(actor: Actor, params: { projectId?: string } & Record<string, unknown>) {
    // Supporters have their own queue endpoints — the triage list is the
    // product org's view.
    if (isExternalSupporter(actor)) {
      throw new AppError("IT supporters use the support queue", 403);
    }

    if (params.projectId) {
      await this.projectService.getProject(actor, params.projectId);
      return this.feedbackRepo.fetchPaginated(params as any);
    }

    // Cross-project view, scoped to the actor's own org: admins (including
    // superadmin, whose own org is never a real client company) see their
    // org's tickets; plain users only projects they're members of.
    const isOrgWideManager = seesAllProjects(actor);
    const result = isOrgWideManager
      ? await this.feedbackRepo.fetchPaginated({
          ...params,
          organizationId: actor.organizationId ?? undefined,
        } as any)
      : await this.feedbackRepo.fetchPaginated({ ...params, restrictedUserId: actor.id } as any);

    // This list spans many projects, so the "Manage" action's authority (same
    // bar as manageFeedback: admin/superadmin, or this item's project's team
    // lead) can't be decided with the single page-level flag the per-project
    // Tickets tab uses. Resolve every project this actor leads in one query
    // instead of one per row, then stamp each item.
    const leadProjectIds = isOrgWideManager
      ? null
      : new Set(await this.memberRepo.findLeadProjectIds(actor.id));
    for (const fb of result.data) {
      fb.canManage = isOrgWideManager || Boolean(leadProjectIds?.has(fb.projectId));
    }
    return result;
  }

  // One ticket, for someone in the product org who can see its project — the
  // same bar as the triage list: IT supporters use their own queue, and items
  // still in a client company's IT queue don't exist here. Used by the VS Code
  // extension's ticket agent (modules/ticketAgent).
  async getVisible(actor: Actor, id: string): Promise<Feedback> {
    if (isExternalSupporter(actor)) {
      throw new AppError("IT supporters use the support queue", 403);
    }
    const fb = await this.feedbackRepo.findById(id);
    this.assertVisibleToOrg(fb);
    await this.projectService.getProject(actor, fb.projectId);
    return fb;
  }

  // Items still sitting in (or resolved by) a client company's IT queue don't
  // exist as far as the product org is concerned.
  private assertVisibleToOrg(fb: Feedback | null): asserts fb is Feedback {
    if (!fb || fb.deletedAt) throw new AppError("Feedback not found", 404);
    if (fb.clientCompanyId && fb.supportStatus !== SupportStatus.ESCALATED) {
      throw new AppError("Feedback not found", 404);
    }
  }

  // The escalating IT supporter, only while their account is active. The loaded
  // relation includes a deactivated one (so it can be named), and they must not
  // be contacted; findUserById already leaves them out.
  private async activeEscalator(fb: Feedback) {
    if (fb.escalatedBy?.deletedAt) return null;
    return fb.escalatedBy ?? (await this.authRepo.findUserById(fb.escalatedById));
  }

  // Post-escalation, the escalating IT supporter is the contact for all
  // lifecycle emails (they relay to their end users). Direct submissions keep
  // emailing the original submitter.
  private async resolveEmailRecipient(fb: Feedback): Promise<{ email: string; name: string }> {
    if (fb.escalatedById) {
      const supporter = await this.activeEscalator(fb);
      if (supporter) {
        return {
          email: supporter.email,
          name: [supporter.firstName, supporter.lastName].filter(Boolean).join(" "),
        };
      }
    }
    return { email: fb.submitterEmail, name: fb.submitterName };
  }

  async manageFeedback(
    actor: Actor,
    id: string,
    data: { status?: string; assignedToIds?: string[]; adminResponse?: string | null }
  ) {
    const fb = await this.feedbackRepo.findById(id);
    this.assertVisibleToOrg(fb);
    const project = await this.projectService.getProject(actor, fb.projectId);

    // Admins/superadmins and the project's team lead can do anything here.
    // An assignee who isn't a manager can still drive the item's status
    // (and leave a note) all the way through to closed — they just can't
    // reassign it to someone else, which stays a management decision.
    const canManage = await this.projectService.canManageProject(actor, fb.projectId);
    const isAssignee = (fb.assignees ?? []).some((u) => u.id === actor.id);
    if (!canManage && !isAssignee) {
      throw new AppError("Only admins, this project's team lead, or an assignee can do this", 403);
    }
    if (!canManage && data.assignedToIds !== undefined) {
      throw new AppError("Only admins or this project's team lead can reassign feedback", 403);
    }

    // Both checked before anything is saved, so a refused update changes nothing.
    if (data.status !== undefined) assertValidStatusTransition(fb.status, data.status, fb.pausedFrom);
    // The assignee rule applies only when this update moves the ticket there or takes its
    // last assignee off — one already there with nobody on it can still be given a note.
    const nextStatus = data.status ?? fb.status;
    const hadAssignee = (fb.assignees ?? []).length > 0;
    const hasAssignee = data.assignedToIds !== undefined ? data.assignedToIds.length > 0 : hadAssignee;
    if (ASSIGNEE_REQUIRED_STATUSES.has(nextStatus) && !hasAssignee && (nextStatus !== fb.status || hadAssignee)) {
      throw new AppError(
        `A ticket can't be ${FEEDBACK_STATUS_LABELS[nextStatus]} without an assignee — pick someone to work on it first.`,
        422
      );
    }

    const patch: Record<string, unknown> = {};
    if (data.adminResponse !== undefined) patch.adminResponse = data.adminResponse;

    // Newly-assigned users get notified once the update is persisted.
    let newlyAssignedUsers: { id: string; email: string; firstName: string; lastName: string | null }[] = [];
    if (data.assignedToIds !== undefined) {
      const uniqueIds = [...new Set(data.assignedToIds)];
      // Restricted to this project's members — nobody outside the project can be assigned.
      const projectMembers = await this.memberRepo.findMemberUsers(fb.projectId);
      const memberMap = new Map(projectMembers.map((m) => [m.id, m]));
      // The dialog sends the whole list back, so someone already assigned may
      // stay — deactivated since, or no longer on the project (or never listed on
      // it, like a project.manageall holder who took it on themselves, below).
      // They aren't in projectMembers, so can't be newly assigned.
      const assigned = new Map((fb.assignees ?? []).map((u) => [u.id, u]));
      const users: typeof projectMembers = [];
      for (const uid of uniqueIds) {
        let member = memberMap.get(uid) ?? assigned.get(uid);
        // A holder of project.manageall acts as team lead on every project in their
        // organisation (ProjectService.getProjectRole) without a membership row, so
        // they may take an item on themselves. Anyone else has to be a member.
        if (!member && uid === actor.id && can(actor, "project.manageall")) {
          member = await this.authRepo.findUserById(actor.id);
        }
        if (!member) throw new AppError("You can only assign members of this project", 422);
        users.push(member);
      }

      const before = new Set((fb.assignees ?? []).map((u) => u.id));
      await this.feedbackRepo.setAssignees(fb, users.map((u) => ({ id: u.id })));
      newlyAssignedUsers = users.filter((u) => !before.has(u.id));

      // Assigning implicitly moves logged/acknowledged feedback forward.
      if (uniqueIds.length > 0 && data.status === undefined && (fb.status === FeedbackStatus.LOGGED || fb.status === FeedbackStatus.ACKNOWLEDGED)) {
        patch.status = FeedbackStatus.ASSIGNED;
      }
    }
    if (data.status !== undefined) patch.status = data.status;
    if (patch.status && patch.status !== fb.status) {
      const now = new Date();
      patch.statusUpdatedAt = now;
      // Remember where a paused ticket stood, and forget it once it resumes.
      if (patch.status === FeedbackStatus.PAUSED) patch.pausedFrom = fb.status;
      else if (fb.status === FeedbackStatus.PAUSED) patch.pausedFrom = null;
      // SLA timestamps — each is set once, the first time it applies (see
      // modules/sla). Any stage past "logged" counts as the first response
      // if nobody has commented yet.
      if (!fb.firstResponseAt && patch.status !== FeedbackStatus.LOGGED) {
        patch.firstResponseAt = now;
      }
      if (!fb.resolvedAt && (patch.status === FeedbackStatus.RESOLVED || patch.status === FeedbackStatus.CLOSED)) {
        patch.resolvedAt = now;
      }
      if (!fb.closedAt && patch.status === FeedbackStatus.CLOSED) {
        patch.closedAt = now;
      }
    }

    const updated = Object.keys(patch).length > 0 ? await this.feedbackRepo.update(fb.id, patch as any) : await this.feedbackRepo.findById(fb.id);

    // One history row per stage entered — powers the duration-per-stage timeline.
    if (patch.status && patch.status !== fb.status) {
      this.historyRepo
        .create({ feedbackId: fb.id, status: patch.status as string, enteredAt: patch.statusUpdatedAt as Date })
        .catch((e: Error) => console.error("[feedback] history entry failed:", e.message));
    }

    ActivityService.Instance.log(actor, {
      action: "feedback.updated",
      summary: `Updated feedback "${fb.title}" to ${updated?.status} in project "${project.name}"`,
      entityType: "feedback",
      entityId: fb.id,
      metadata: { projectId: fb.projectId },
    });

    // Closing an escalated item is handled separately below (notifies the
    // supporter, not the generic "your feedback is now X" copy) — everything
    // else emails the external contact about the stage change as usual: the
    // original submitter for direct items, the escalating IT supporter for
    // escalated ones (mid-workflow stages still reach the supporter this way).
    const isEscalatedClose =
      patch.status === FeedbackStatus.CLOSED && Boolean(fb.escalatedById);
    if (updated && patch.status && patch.status !== fb.status && !isEscalatedClose) {
      const copy = STATUS_EMAIL_COPY[updated.status];
      if (copy) {
        const recipient = await this.resolveEmailRecipient(fb);
        sendFeedbackStatusEmail(
          recipient.email,
          recipient.name,
          project.name,
          ticketLabel(fb),
          updated.status,
          copy,
          updated.adminResponse ?? null,
          project.organizationId
        ).catch((e: Error) => console.error("[feedback] status email failed:", e.message));
      }
    }

    // An escalated item was just closed — the escalating supporter is
    // notified (in-app + email) since they're the one who has to relay the
    // fix to their end user; the end user never sees this transition directly.
    if (updated && isEscalatedClose && patch.status !== fb.status) {
      const supporter = await this.activeEscalator(fb);
      this.notificationService
        .notifyFeedbackClosedForSupporter(supporter, {
          feedbackId: fb.id,
          projectId: fb.projectId,
          projectName: project.name,
          companyName: fb.clientCompany?.name ?? "your company",
          title: ticketLabel(fb),
          adminResponse: updated.adminResponse ?? null,
          organizationId: project.organizationId,
        })
        .catch((e: Error) => console.error("[feedback] closed-supporter notify failed:", e.message));
    }

    // Notify newly-assigned users (in-app + email), fire-and-forget. The actor
    // is excluded — nobody is notified about their own action.
    const notifyUsers = newlyAssignedUsers.filter((u) => u.id !== actor.id);
    if (notifyUsers.length) {
      const me = await this.authRepo.findUserById(actor.id);
      const assignedByName = me
        ? [me.firstName, me.lastName].filter(Boolean).join(" ")
        : "An admin";
      this.notificationService.notifyFeedbackAssigned(notifyUsers, {
        feedbackId: fb.id,
        projectId: fb.projectId,
        projectName: project.name,
        title: ticketLabel(fb),
        assignedByName,
        organizationId: project.organizationId,
      }).catch((e: Error) => console.error("[feedback] assignment notify failed:", e.message));
    }

    return updated;
  }

  // Fixing a ticket that was raised against the wrong project (a customer picked
  // the wrong product, or a form link was shared around): re-files it under
  // `projectId`. Same rules as BugService.moveBug: the actor must manage BOTH
  // projects, both must be in their organisation, and only what depended on the old
  // project changes (FeedbackRepository.moveToProject). Assignment is limited to a
  // project's members, so whoever is assigned and not on the new project is
  // unassigned.
  //
  // A ticket that came in through a client company's form stays out of this: that
  // company is tied to one project, and the ticket would no longer match it.
  async moveFeedback(actor: Actor, id: string, data: { projectId: string }) {
    const fb = await this.feedbackRepo.findById(id);
    this.assertVisibleToOrg(fb);
    if (fb.clientCompanyId) {
      throw new AppError(
        "This ticket came in through a client company's form, so it stays with that company's project.",
        422
      );
    }
    if (fb.projectId === data.projectId) {
      throw new AppError("This ticket is already in that project.", 422);
    }
    const source = await this.projectService.getProject(actor, fb.projectId);
    await this.projectService.assertCanManageProject(actor, fb.projectId);

    const target = await this.projectService.getProject(actor, data.projectId);
    if (!(await this.projectService.canManageProject(actor, data.projectId))) {
      throw new AppError(
        `You can only move a ticket to a project you manage, and you don't manage "${target.name}".`,
        403
      );
    }

    const members = await this.memberRepo.findMemberUsers(data.projectId);
    const onTarget = new Set(members.map((m) => m.id));
    const keepAssigneeIds = (fb.assignees ?? []).filter((u) => onTarget.has(u.id)).map((u) => u.id);

    const moved = await this.feedbackRepo.moveToProject(fb.id, {
      projectId: data.projectId,
      keepAssigneeIds,
    });

    // Notifications already sent about this ticket still point at the project it left.
    this.notificationService
      .repointItem("feedback", fb.id, fb.projectId, data.projectId)
      .catch((e: Error) => console.error("[feedback] move: repointing notifications failed:", e.message));

    ActivityService.Instance.log(actor, {
      action: "feedback.moved",
      summary: `Moved feedback "${fb.title}" from project "${source.name}" to project "${target.name}"`,
      entityType: "feedback",
      entityId: fb.id,
      metadata: { projectId: data.projectId, fromProjectId: fb.projectId },
    });

    // The new project's team has never heard of it, so it arrives like a new ticket.
    this.notifyProjectTeamOfNewFeedback(target, fb, actor.id);

    return moved;
  }

  // Assigns several tickets to one member in a single validated batch. Every
  // ticket's visibility, project manage rights, and assignee membership are
  // verified up front before any ticket is mutated.
  async bulkAssign(
    actor: Actor,
    data: { ids: string[]; assignedToId: string; mode?: "set" | "add" }
  ) {
    const mode = data.mode ?? "set";
    const uniqueIds = [...new Set(data.ids)];
    // Tickets are read a few at a time, and project access is checked once per
    // project rather than once per ticket — a long selection used to take
    // one-ticket-at-a-time round-trips and outlive the client's request timeout.
    const items: Feedback[] = await mapLimit(uniqueIds, BULK_CONCURRENCY, async (id: string) => {
      const fb = await this.feedbackRepo.findById(id);
      this.assertVisibleToOrg(fb);
      return fb;
    });
    for (const projectId of new Set(items.map((fb) => fb.projectId))) {
      await this.projectService.getProject(actor, projectId);
    }

    const projectIds = [...new Set(items.map((fb) => fb.projectId))];
    for (const projectId of projectIds) {
      const canManage = await this.projectService.canManageProject(actor, projectId);
      if (!canManage) {
        throw new AppError("Only admins or this project's team lead can reassign feedback", 403);
      }
    }

    const selfAssignable = data.assignedToId === actor.id && can(actor, "project.manageall");
    for (const projectId of projectIds) {
      const projectItems = items.filter((fb) => fb.projectId === projectId);
      const needsMembership = projectItems.some(
        (fb) => !(fb.assignees ?? []).some((u) => u.id === data.assignedToId)
      );
      if (needsMembership && !selfAssignable) {
        const projectMembers = await this.memberRepo.findMemberUsers(projectId);
        if (!projectMembers.some((m) => m.id === data.assignedToId)) {
          throw new AppError("You can only assign members of this project", 422);
        }
      }
    }

    const results: (Feedback | null)[] = await mapLimit(items, BULK_CONCURRENCY, (fb: Feedback) => {
      const currentIds = (fb.assignees ?? []).map((u) => u.id);
      const nextIds =
        mode === "add"
          ? [...new Set([...currentIds, data.assignedToId])]
          : [data.assignedToId];
      const unchanged =
        currentIds.length === nextIds.length &&
        nextIds.every((uid) => currentIds.includes(uid));
      return unchanged ? fb : this.manageFeedback(actor, fb.id, { assignedToIds: nextIds });
    });
    return results.filter((r): r is Feedback => Boolean(r));
  }

  // Only admins/superadmins and the project's team lead can delete — the same
  // bar as reassignment, since removing an item is a management decision.
  async deleteFeedback(actor: Actor, id: string): Promise<void> {
    const fb = await this.feedbackRepo.findById(id);
    this.assertVisibleToOrg(fb);
    await this.projectService.getProject(actor, fb.projectId);
    await this.projectService.assertCanManageProject(actor, fb.projectId);
    await this.removeFeedback(actor, fb);
  }

  // The same rule as deleteFeedback, checked on every ticket before any is
  // removed: one the actor may not delete stops the lot.
  async bulkDelete(actor: Actor, data: { ids: string[] }): Promise<void> {
    const items: Feedback[] = [];
    for (const id of new Set(data.ids)) {
      const fb = await this.feedbackRepo.findById(id);
      this.assertVisibleToOrg(fb);
      await this.projectService.getProject(actor, fb.projectId);
      items.push(fb);
    }
    for (const projectId of new Set(items.map((fb) => fb.projectId))) {
      await this.projectService.assertCanManageProject(actor, projectId);
    }
    for (const fb of items) {
      await this.removeFeedback(actor, fb);
    }
  }

  // Removes a ticket the caller has already been cleared to delete, and logs it.
  private async removeFeedback(actor: Actor, fb: Feedback): Promise<void> {
    const project = await this.projectService.getProject(actor, fb.projectId);
    await this.feedbackRepo.softDelete(fb.id);

    ActivityService.Instance.log(actor, {
      action: "feedback.deleted",
      summary: `Deleted feedback "${fb.title}" in project "${project.name}"`,
      entityType: "feedback",
      entityId: fb.id,
      metadata: { projectId: fb.projectId },
    });
  }

  // Ordered stage-entry timestamps — the caller (DTO) derives per-stage
  // durations from consecutive entries.
  async getFeedbackTimeline(actor: Actor, id: string) {
    const fb = await this.feedbackRepo.findById(id);
    this.assertVisibleToOrg(fb);
    await this.projectService.getProject(actor, fb.projectId);
    return this.historyRepo.findByFeedback(id);
  }

  // ── Ticket lookup — a submitter's own history, no account (public) ──────────

  // Never reveals whether the email has any tickets — always resolves the
  // same way, same convention as AuthService.forgotPassword. Uses its own,
  // much longer TTL than auth OTPs (see env.ticketLookupCodeTtlMinutes) —
  // read-only access to your own tickets, not an account action, so it's
  // fine for the same code to keep working across a multi-day check-in.
  // Requesting another code doesn't cancel the recent ones (see
  // MAX_LIVE_LOOKUP_CODES) — a code already saved in the WhatsApp widget, or
  // sitting in an inbox, keeps working until its own expiry.
  async requestMyTicketsCode(
    email: string,
    { awaitDelivery = false }: { awaitDelivery?: boolean } = {}
  ): Promise<void> {
    const code = generateOtp(6);
    await this.lookupCodeRepo.invalidateAllButNewest(email, MAX_LIVE_LOOKUP_CODES - 1);
    await this.lookupCodeRepo.save({
      email,
      codeHash: hashToken(code),
      expiresAt: new Date(Date.now() + env.ticketLookupCodeTtlMinutes * 60 * 1000),
    });
    if (!env.isProduction) console.info(`[otp] my-tickets code for ${email}: ${code}`);
    if (awaitDelivery) {
      await sendTicketLookupCodeEmail(email, code);
      return;
    }
    sendTicketLookupCodeEmail(email, code).catch((e: Error) =>
      console.error("[mailer] ticket lookup code failed:", e.message)
    );
  }

  // Read-only, so the code isn't single-use — it's valid for repeated
  // lookups (e.g. on every page refresh) until it naturally expires or a new
  // one is requested (which invalidates it). See requestMyTicketsCode.
  async listMyTickets(email: string, code: string) {
    const active = await this.lookupCodeRepo.findActive(email, hashToken(code));
    if (!active) throw new AppError("Invalid or expired code", 401);

    const rows = await this.feedbackRepo.findBySubmitterEmail(email);
    return rows.map(toMyTicketResponse);
  }

  // Tickets remembered in the browser extension: each { id, ticketSecret } is
  // checked against its own HMAC signature so no email OTP code is needed, and
  // any invalid/deleted entry is silently skipped rather than failing the batch.
  async listExtensionTickets(items: { id: string; ticketSecret: string }[]) {
    if (items.length === 0) return [];
    const secretById = new Map(items.map((i) => [i.id, i.ticketSecret]));
    const rows = await this.feedbackRepo.findByIdsForSubmitter([...secretById.keys()]);
    return rows
      .filter((fb) => {
        const secret = secretById.get(fb.id);
        return Boolean(secret && verifyTicketSecret(fb.id, fb.submitterEmail, secret));
      })
      .map(toMyTicketResponse);
  }

  // A resolved ticket's one-time satisfaction rating. Same ownership proof as
  // the rest of "My Tickets" (email + the emailed OTP code, or the browser
  // extension's ticketSecret) — works for both tiers since rating is a plain
  // field on the row, not part of either lifecycle. Only allowed once the
  // ticket reads as "resolved" to the submitter, and only once per ticket.
  async submitRating(
    id: string,
    proofOrEmail: { email?: string; code?: string; ticketSecret?: string } | string,
    ratingOrCode: number | string,
    maybeRating?: number
  ) {
    const proof =
      typeof proofOrEmail === "string"
        ? { email: proofOrEmail, code: String(ratingOrCode) }
        : proofOrEmail;
    const rating = typeof proofOrEmail === "string" ? (maybeRating as number) : (ratingOrCode as number);
    let fb: Feedback | null = null;
    if (proof.ticketSecret) {
      fb = await this.feedbackRepo.findById(id);
      if (!fb || fb.deletedAt || !verifyTicketSecret(fb.id, fb.submitterEmail, proof.ticketSecret)) {
        throw new AppError("Feedback not found", 404);
      }
    } else {
      const email = proof.email ?? "";
      const active = await this.lookupCodeRepo.findActive(email, hashToken(proof.code ?? ""));
      if (!active) throw new AppError("Invalid or expired code", 401);
      fb = await this.feedbackRepo.findById(id);
      if (!fb || fb.deletedAt || fb.submitterEmail.toLowerCase() !== email.toLowerCase()) {
        throw new AppError("Feedback not found", 404);
      }
    }
    if (toSubmitterStatus(fb) !== SubmitterTicketStatus.RESOLVED) {
      throw new AppError("You can only rate a ticket once it's resolved", 422);
    }
    if (fb.rating != null) {
      throw new AppError("This ticket has already been rated", 409);
    }

    const updated = await this.feedbackRepo.update(fb.id, { rating } as any);

    const project = await this.projectRepo.findById(fb.projectId);
    ActivityService.Instance.log(
      { id: null, organizationId: project?.organizationId ?? null },
      {
        action: "feedback.rated",
        summary: `Submitter rated "${fb.title}" ${rating}/5 in project "${project?.name}"`,
        entityType: "feedback",
        entityId: fb.id,
        metadata: { projectId: fb.projectId, rating },
      }
    );

    return toMyTicketResponse(updated as Feedback);
  }

  // ── Feedback-form link management (admin) ───────────────────────────────────

  // The token is minted once and kept forever after: toggling only flips
  // feedbackEnabled (which findByFeedbackToken checks), so a disable followed
  // by a re-enable brings back the exact same form link instead of orphaning
  // whatever's already shared. Enabling/disabling is still the project's team
  // lead's call — this used to lean on the route guard alone.
  //
  // extensionReports: whether the project's customers may also report from the
  // browser extension (found by the project's sites, or the form's link, and
  // drafting with the organisation's AI key). Only counts while the form is on.
  async setFeedbackLink(actor: Actor, projectId: string, change: { enabled?: boolean; extensionReports?: boolean }) {
    const project = await this.projectService.getProject(actor, projectId);
    await this.projectService.assertCanManageProject(actor, projectId);
    if (change.enabled !== undefined) {
      if (change.enabled && !project.feedbackToken) {
        project.feedbackToken = randomUUID();
      }
      project.feedbackEnabled = change.enabled;
    }
    if (change.extensionReports !== undefined) {
      project.extensionReportsEnabled = change.extensionReports;
    }
    await this.projectRepo.save(project);
    return {
      feedbackToken: project.feedbackEnabled ? project.feedbackToken : null,
      extensionReports: Boolean(project.feedbackEnabled && project.extensionReportsEnabled),
    };
  }

  // ── Customer reports from the browser extension (public) ────────────────────

  // Which product a site belongs to, for a customer reporting from the browser
  // extension: only projects that take extension reports, and only when one
  // product clearly owns the site (otherwise the customer pastes the form's
  // link). Gives out the form's token, which is already public by design.
  async siteProduct(site: string): Promise<{ token: string; projectName: string } | null> {
    let host: string;
    try {
      host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(site) ? site : `http://${site}`).host.toLowerCase();
    } catch {
      return null;
    }
    if (!host || SHARED_HOST.test(host)) return null;
    const listed = ((await this.projectRepo.findTakingExtensionReports()) as Project[]).filter(
      (p) => p.feedbackToken && siteMatches(p.sites ?? [], host)
    );
    const exact = listed.filter((p) => siteMatches((p.sites ?? []).filter((s: string) => !s.startsWith("*.")), host));
    const pick = exact.length ? exact : listed;
    if (pick.length !== 1) return null;
    return { token: pick[0]!.feedbackToken as string, projectName: pick[0]!.name };
  }

  // The AI's write-up of a customer's report, before they send it. Only where
  // the project takes extension reports; nothing is saved.
  async customerDraft(
    token: string,
    body: {
      type: CustomerReportType;
      roughDescription?: string;
      form: { title?: string; description?: string };
      answers?: FollowUpAnswer[];
      pageUrl?: string;
      browserLog?: string;
      images?: { mimeType: "image/jpeg" | "image/png" | "image/webp"; data: string }[];
    }
  ) {
    const { project } = await this.resolveFormToken(token);
    if (!project.extensionReportsEnabled) {
      throw new AppError("This product doesn't take reports from the browser extension", 404);
    }
    return TicketDraftService.Instance.customerReport(project, body);
  }
}
