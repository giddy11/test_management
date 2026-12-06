// modules/feedback/controllers/feedbackComment.controller.ts
// Shared by three route files: the product-team routes and the IT-support
// portal routes both use the staff-facing methods (the service resolves
// which tier owns the ticket); the public routes use the submitter-facing
// ones.
import { FeedbackCommentService } from "../services/feedbackComment.service";
import { toFeedbackCommentResponse } from "../dto/feedback.dto";

const { ApiResponse } = require("../../../shared/response/apiResponse");
const { sendStoredFile } = require("../../../shared/response/fileResponse");

// Multipart form fields are strings only — the client JSON-encodes the
// mention id array. A malformed value is treated as "no mentions" rather
// than failing the whole comment post.
function parseMentionedUserIds(raw: unknown): string[] | undefined {
  if (typeof raw !== "string" || !raw) return undefined;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v) => typeof v === "string") : undefined;
  } catch {
    return undefined;
  }
}

export class FeedbackCommentController {
  // ── Staff ────────────────────────────────────────────────────────────────
  static async list(req: any, res: any, next: any) {
    try {
      const comments = await FeedbackCommentService.Instance.listForStaff(
        req.user,
        req.validated.params.id
      );
      res.status(200).json(ApiResponse.ok("Comments fetched", comments.map(toFeedbackCommentResponse)));
    } catch (err) {
      next(err);
    }
  }

  // The file itself, not an ApiResponse (see FeedbackCommentService.readAttachmentForStaff).
  static async downloadAttachment(req: any, res: any, next: any) {
    try {
      const { id, commentId, index } = req.validated.params;
      sendStoredFile(res, await FeedbackCommentService.Instance.readAttachmentForStaff(req.user, id, commentId, index));
    } catch (err) {
      next(err);
    }
  }

  static async create(req: any, res: any, next: any) {
    try {
      const files = (req.files ?? []) as { buffer: Buffer; originalname: string; mimetype: string; size: number }[];
      const comment = await FeedbackCommentService.Instance.addForStaff(
        req.user,
        req.validated.params.id,
        req.validated.body.body,
        files,
        req.validated.body.parentId,
        parseMentionedUserIds(req.validated.body.mentionedUserIds)
      );
      res.status(201).json(ApiResponse.created("Comment posted", toFeedbackCommentResponse(comment)));
    } catch (err) {
      next(err);
    }
  }

  // ── Public (the submitter — email + OTP code, or the extension's ticketSecret) ──
  static async publicList(req: any, res: any, next: any) {
    try {
      const { email, code, ticketSecret } = req.validated.body;
      const comments = await FeedbackCommentService.Instance.listForSubmitter(
        req.validated.params.id,
        { email, code, ticketSecret }
      );
      res.status(200).json(ApiResponse.ok("Comments fetched", comments.map(toFeedbackCommentResponse)));
    } catch (err) {
      next(err);
    }
  }

  static async publicEmailTranscript(req: any, res: any, next: any) {
    try {
      const { email, code, ticketSecret, timeZone } = req.validated.body;
      await FeedbackCommentService.Instance.emailTranscriptToSubmitter(
        req.validated.params.id,
        { email, code, ticketSecret },
        timeZone
      );
      res.status(200).json(ApiResponse.ok("Transcript sent", null));
    } catch (err) {
      next(err);
    }
  }

  static async publicCreate(req: any, res: any, next: any) {
    try {
      const files = (req.files ?? []) as { buffer: Buffer; originalname: string; mimetype: string; size: number }[];
      const { email, code, ticketSecret, body, parentId } = req.validated.body;
      const comment = await FeedbackCommentService.Instance.addForSubmitter(
        req.validated.params.id,
        { email, code, ticketSecret },
        body,
        files,
        parentId
      );
      res.status(201).json(ApiResponse.created("Comment posted", toFeedbackCommentResponse(comment)));
    } catch (err) {
      next(err);
    }
  }

}
