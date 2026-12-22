// modules/whatsappMessage/services/whatsappMessage.service.ts
//
// The tally of WhatsApp messages opened from a bug, feature request or ticket.
//
// ServiceDesk4u does not send these: the client opens WhatsApp with a drafted
// message and the person presses send there. What is recorded here is "someone
// opened WhatsApp with a draft about this item", which is the closest the product
// can know. Anyone who can open the item can start one, and anyone who can open
// it sees the count, so access is the item's project, exactly as for ticket links.
import { WhatsappMessageRepository } from "../repositories/whatsappMessage.repository";
import type { WhatsappItemType } from "../entities/whatsappMessage.entity";
import { TicketLinkRepository } from "../../ticketLink/repositories/ticketLink.repository";
import { FeedbackRepository } from "../../feedback/repositories/feedback.repository";
import { ProjectService } from "../../project/services/project.service";
import type { Actor } from "../../../shared/types/actor";

const { AppError } = require("../../../shared/errors/AppError");
const { UserRole } = require("../../../config/constants");
const { AuthRepository } = require("../../auth/repositories/auth.repository");
const { AccessRepository } = require("../../access/repositories/access.repository");

const RECENT_LIMIT = 10;
const MAX_NAME_LENGTH = 120;

export interface WhatsappItemKey {
  type: WhatsappItemType;
  id: string;
}

export interface RecordMessageInput extends WhatsappItemKey {
  // A teammate. Their name is read from their account, never from the request.
  recipientUserId?: string | null;
  // Only for someone who has no account here (the customer on a ticket).
  recipientName?: string | null;
  purpose: string;
}

export interface WhatsappHistoryResponse {
  count: number;
  recent: {
    id: string;
    recipientName: string;
    recipientUserId: string | null;
    purpose: string;
    senderName: string | null;
    createdAt: Date;
  }[];
}

// Who is on the project, in the order the picker shows them.
export type RecipientRole = "admin" | "team_lead" | "member" | "viewer";
const ROLE_RANK: Record<RecipientRole, number> = { admin: 0, team_lead: 1, member: 2, viewer: 3 };

export interface WhatsappRecipient {
  id: string;
  name: string;
  phoneNumber: string | null;
  role: RecipientRole;
}

const fullName = (u: { firstName?: string | null; lastName?: string | null }) =>
  [u.firstName, u.lastName].filter(Boolean).join(" ");

export class WhatsappMessageService {
  static Instance = new WhatsappMessageService();

  constructor(
    private repo: WhatsappMessageRepository = WhatsappMessageRepository.Instance,
    private linkRepo: TicketLinkRepository = TicketLinkRepository.Instance,
    private projectService: ProjectService = ProjectService.Instance,
    private authRepo: any = AuthRepository.Instance,
    private accessRepo: any = AccessRepository.Instance,
    private feedbackRepo: FeedbackRepository = FeedbackRepository.Instance
  ) {}

  // The item, 404 if it is gone or not visible (a ticket still in a client
  // company's own queue counts as not visible), then the project access check.
  private async getAccessibleItem(actor: Actor, key: WhatsappItemKey) {
    const [ref] = await this.linkRepo.resolveTickets([key]);
    if (!ref) throw new AppError("Item not found", 404);
    const project = await this.projectService.getProject(actor, ref.projectId);
    return { ref, project };
  }

  async getHistory(actor: Actor, key: WhatsappItemKey): Promise<WhatsappHistoryResponse> {
    await this.getAccessibleItem(actor, key);
    const [count, recent] = await Promise.all([
      this.repo.count(key.type, key.id),
      this.repo.recent(key.type, key.id, RECENT_LIMIT),
    ]);
    return {
      count,
      recent: recent.map((r) => ({
        id: r.id,
        recipientName: r.recipientName,
        recipientUserId: r.recipientUserId,
        purpose: r.purpose,
        senderName: r.senderName,
        createdAt: r.createdAt,
      })),
    };
  }

  // Everyone an admin or team lead can message about this item: the project's
  // members PLUS whoever sees every project in the organisation (administrators
  // aren't listed as members — they simply have access to all of them).
  // Limited to people who manage the project, since it hands out phone numbers.
  async getRecipients(actor: Actor, key: WhatsappItemKey): Promise<WhatsappRecipient[]> {
    const { ref, project } = await this.getAccessibleItem(actor, key);
    await this.projectService.assertCanManageProject(actor, ref.projectId);

    const memberRole = new Map<string, string>();
    for (const m of project.memberships ?? []) memberRole.set(m.userId, m.role);
    const orgWide: string[] = project.organizationId
      ? await this.accessRepo.userIdsWithPermission(project.organizationId, "project.readall")
      : [];

    const ids = [...new Set([...memberRole.keys(), ...orgWide])].filter((id) => id !== actor.id);
    if (ids.length === 0) return [];
    const orgWideSet = new Set(orgWide);

    const users: any[] = await this.authRepo.findUsersByIds(ids);
    return users
      // Accounts that are gone, belong to another organisation, or are a customer's
      // IT supporter are never offered.
      .filter(
        (u) =>
          !u.deletedAt &&
          u.organizationId === project.organizationId &&
          u.role !== UserRole.IT_SUPPORT &&
          !u.clientCompanyId
      )
      .map((u): WhatsappRecipient => {
        const role: RecipientRole =
          u.role === UserRole.ADMIN || u.role === UserRole.SUPERADMIN
            ? "admin"
            : memberRole.get(u.id) === "team_lead"
              ? "team_lead"
              : memberRole.has(u.id)
                ? "member"
                : orgWideSet.has(u.id)
                  ? "viewer"
                  : "member";
        return { id: u.id, name: fullName(u) || u.email, phoneNumber: u.phoneNumber ?? null, role };
      })
      .sort((a, b) => ROLE_RANK[a.role] - ROLE_RANK[b.role] || a.name.localeCompare(b.name));
  }

  // The WhatsApp number of someone named on an item, for when the page has none:
  // it only knows project members' numbers, and an administrator often isn't one.
  // With userId: who raised the item or is assigned to it. Without: whoever sent
  // a ticket in, matched by the ticket's email (the phone field on the form and
  // widget is optional). Only ever an account in the project's own organisation.
  async getContact(
    actor: Actor,
    key: WhatsappItemKey,
    userId?: string | null
  ): Promise<{ phoneNumber: string | null }> {
    const { project } = await this.getAccessibleItem(actor, key);
    const none = { phoneNumber: null };
    if (!project.organizationId) return none;

    let user = null;
    if (userId) {
      // Only the item's own people, so this can't be used to look up anyone's number.
      if (!(await this.repo.isOnItem(key.type, key.id, userId))) return none;
      user = await this.authRepo.findUserById(userId);
    } else if (key.type === "feedback") {
      const email = (await this.feedbackRepo.findById(key.id))?.submitterEmail?.trim();
      if (email) user = await this.authRepo.findByEmailInOrg(email, project.organizationId);
    }

    const usable = user && !user.deletedAt && user.organizationId === project.organizationId;
    return usable ? { phoneNumber: user.phoneNumber ?? null } : none;
  }

  async record(actor: Actor, input: RecordMessageInput): Promise<void> {
    const { project } = await this.getAccessibleItem(actor, input);

    let recipientUserId: string | null = null;
    let recipientName: string;
    if (input.recipientUserId) {
      const user = await this.authRepo.findUserById(input.recipientUserId);
      // Same organisation as the project: never a way to log (or learn of) someone elsewhere.
      if (!user || !project.organizationId || user.organizationId !== project.organizationId) {
        throw new AppError("That person isn't in this organisation", 422);
      }
      recipientUserId = user.id;
      recipientName = fullName(user) || user.email;
    } else {
      // A customer on a ticket has no account; nothing else is messaged without one.
      const name = input.recipientName?.trim();
      if (input.type !== "feedback" || !name) {
        throw new AppError("Who was the message for?", 422);
      }
      recipientName = name.slice(0, MAX_NAME_LENGTH);
    }

    await this.repo.record({
      itemType: input.type,
      itemId: input.id,
      senderId: actor.id,
      recipientUserId,
      recipientName,
      purpose: input.purpose,
    });
  }
}
