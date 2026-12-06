// modules/emailLog/services/emailLog.service.ts
//
// The email log: written from the mail sender, read by platform admins. Reading
// is guarded at the route (emaillog.read, platform-only); this service has no
// notion of who is asking because there is nothing to scope — the page shows
// every organisation's mail on purpose.
import { EmailLogRepository, type EmailLogListRow, type EmailLogSummary } from "../repositories/emailLog.repository";
import type { EmailLogFilters, EmailLogSummaryFilters } from "../domain/emailLogQuery";
import { EMAIL_LOG_RETENTION_DAYS, toLogRow, type EmailLogInput } from "../domain/emailLogRow";
import type { Actor } from "../../../shared/types/actor";

const { buildMetaFromTotal } = require("../../../shared/pagination/paginate");
const { AppError } = require("../../../shared/errors/AppError");
const { AuthProvider, OtpType } = require("../../../config/constants");

function extractEmailAddress(raw: string): string {
  const bracketed = /<([^>]+)>/.exec(raw);
  return (bracketed ? bracketed[1] : raw).trim();
}

export class EmailLogService {
  static Instance = new EmailLogService();

  // True while a database error has already been reported and nothing has
  // succeeded since: one warning per outage, not one per email.
  private warned = false;

  constructor(
    private readonly repo: Pick<
      EmailLogRepository,
      "insertMany" | "list" | "summary" | "purgeOlderThan"
    > &
      Partial<Pick<EmailLogRepository, "findById">> = EmailLogRepository.Instance
  ) {}

  // Writes one row per recipient. NEVER throws and is never awaited by the
  // sender: logging an email must not break or delay sending it. A database
  // error is swallowed and reported once.
  async record(inputs: EmailLogInput[]): Promise<void> {
    try {
      if (!inputs.length) return;
      await this.repo.insertMany(inputs.map(toLogRow));
      this.warned = false;
    } catch (e) {
      if (!this.warned) {
        this.warned = true;
        console.warn(
          "[emailLog] could not record sent email (the email itself is unaffected); " +
            "further failures are not reported until one succeeds:",
          e instanceof Error ? e.message : e
        );
      }
    }
  }

  async list(filters: EmailLogFilters, page: number, limit: number) {
    const { rows, total } = await this.repo.list(filters, page, limit);
    return { data: rows as EmailLogListRow[], meta: buildMetaFromTotal(page, limit, total) };
  }

  summary(filters: EmailLogSummaryFilters): Promise<EmailLogSummary> {
    return this.repo.summary(filters);
  }

  // Deletes rows past the retention window. NEVER throws: it runs on a timer
  // and a failed sweep must not take the process down. Returns the rows removed.
  async purgeExpired(days = EMAIL_LOG_RETENTION_DAYS): Promise<number> {
    try {
      return await this.repo.purgeOlderThan(days);
    } catch (e) {
      console.error("[emailLog] retention purge failed:", e instanceof Error ? e.message : e);
      return 0;
    }
  }

  // Re-issues a fresh verification, password-reset, or ticket-lookup code for a
  // credential email row without ever storing or exposing raw secrets.
  async resend(actor: Actor, id: string): Promise<{ kind: string; to: string; message: string }> {
    if (!this.repo.findById) throw new AppError("Email log entry not found", 404);
    const row = await this.repo.findById(id);
    if (!row) throw new AppError("Email log entry not found", 404);

    const email = extractEmailAddress(row.toEmail);
    if (!email) throw new AppError("No valid recipient email on this log entry", 422);

    const { AuthRepository } = require("../../auth/repositories/auth.repository");
    const { AuthService } = require("../../auth/services/auth.service");
    const { FeedbackService } = require("../../feedback/services/feedback.service");
    const { ActivityService } = require("../../activity/services/activity.service");

    let message: string;
    if (row.kind === "verification") {
      const user = await AuthRepository.Instance.findUserByEmail(email);
      if (!user) throw new AppError("No active account found for this email address", 404);
      if (user.isEmailVerified) {
        throw new AppError("This account's email is already verified", 409);
      }
      await AuthService.Instance.issueOtp(user, OtpType.VERIFY_EMAIL, { awaitDelivery: true });
      message = `Fresh verification email sent to ${email}`;
    } else if (
      row.kind === "password_reset" ||
      row.kind === "welcome" ||
      row.kind === "supporter_invite"
    ) {
      const user = await AuthRepository.Instance.findUserByEmail(email);
      if (!user) throw new AppError("No active account found for this email address", 404);
      if (user.provider !== AuthProvider.LOCAL) {
        throw new AppError("This account signs in with Google and has no password to reset", 422);
      }
      await AuthService.Instance.issueOtp(user, OtpType.RESET_PASSWORD, { awaitDelivery: true });
      message =
        row.kind === "password_reset"
          ? `Fresh password reset code sent to ${email}`
          : `Password reset code sent to ${email} so they can sign in`;
    } else if (row.kind === "ticket_lookup_code") {
      await FeedbackService.Instance.requestMyTicketsCode(email, { awaitDelivery: true });
      message = `Fresh ticket lookup code sent to ${email}`;
    } else {
      throw new AppError(
        "Only verification, password reset, and ticket lookup code emails can be re-issued from the email log",
        422
      );
    }

    ActivityService.Instance.log(actor, {
      action: "email_log.resent",
      summary: `${message} (from email log)`,
      entityType: "email_log",
      entityId: row.id,
      metadata: { kind: row.kind, to: email },
    });

    return { kind: row.kind, to: email, message };
  }
}
