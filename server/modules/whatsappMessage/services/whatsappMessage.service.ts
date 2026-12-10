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
import { ProjectService } from "../../project/services/project.service";
import type { Actor } from "../../../shared/types/actor";

const { AppError } = require("../../../shared/errors/AppError");
const { AuthRepository } = require("../../auth/repositories/auth.repository");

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

const fullName = (u: { firstName?: string | null; lastName?: string | null }) =>
  [u.firstName, u.lastName].filter(Boolean).join(" ");

export class WhatsappMessageService {
  static Instance = new WhatsappMessageService();

  constructor(
    private repo: WhatsappMessageRepository = WhatsappMessageRepository.Instance,
    private linkRepo: TicketLinkRepository = TicketLinkRepository.Instance,
    private projectService: ProjectService = ProjectService.Instance,
    private authRepo: any = AuthRepository.Instance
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
