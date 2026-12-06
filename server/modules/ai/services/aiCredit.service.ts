// modules/ai/services/aiCredit.service.ts
// AI tokens: a balance of model tokens, drawn down by what a request actually
// uses (input + output) — and only when it runs on the organisation's key
// (AiService never charges a user's own key). An org admin (ai.managecredits)
// gives people tokens and switches metering on; with it off, AI on the
// organisation's key is free.
//
// Balances move only through AiCreditRepository.applyDelta / spend (atomic,
// ledgered, never below zero).
import type { AiFeature } from "../domain/features";
import { AiRequestError } from "../domain/aiErrors";
import { formatTokens, type AiCharge, type AiCreditCharger } from "../domain/credits";
import { AiCreditRepository } from "../repositories/aiCredit.repository";
import type { Actor } from "../../../shared/types/actor";

const { AppError } = require("../../../shared/errors/AppError");
const { assertPermission } = require("../../../shared/access/can");
const { ActivityService } = require("../../activity/services/activity.service");
const { buildMetaFromTotal } = require("../../../shared/pagination/paginate");

function orgOf(actor: Actor): string {
  if (!actor.organizationId) throw new AppError("No organisation on this account", 403);
  return actor.organizationId;
}

export class AiCreditService implements AiCreditCharger {
  static Instance = new AiCreditService();

  constructor(
    private readonly repo: AiCreditRepository = AiCreditRepository.Instance,
    private readonly activity = ActivityService.Instance
  ) {}

  // ── Charging (called by AiService) ──────────────────────────────────────────

  // Before the request: refuse when the person has no tokens left. The request
  // is settled afterwards, when the provider has reported what it really used.
  // allowEmpty: for requests made by someone who can't top up (a customer's
  // report charged to the project owner) — run anyway, taking what's left.
  async charge(actor: Actor, feature: AiFeature, context: { projectId?: string | null; allowEmpty?: boolean }): Promise<AiCharge | null> {
    if (!actor.organizationId) return null;
    const organizationId = actor.organizationId;
    if (!(await this.repo.isMetered(organizationId))) return null;

    if (!context.allowEmpty && (await this.repo.balanceOf(actor.id)) <= 0) {
      throw new AiRequestError(
        "You are out of AI tokens. Ask your organisation's admin for more, or add your own API key in Settings.",
        402,
        "no_credits"
      );
    }

    let settled: Promise<number> | null = null;
    return {
      settle: (tokens: number) => {
        // Once only: a second call returns what the first took.
        settled ??= this.repo
          .spend({ userId: actor.id, organizationId, tokens, feature, projectId: context.projectId ?? null })
          .catch((err: unknown) => {
            console.error(`[ai] token charge failed user=${actor.id} tokens=${tokens}:`, err instanceof Error ? err.message : err);
            return 0;
          });
        return settled;
      },
    };
  }

  async statusFor(actor: Actor): Promise<{ balance: number } | null> {
    if (!actor.organizationId) return null;
    if (!(await this.repo.isMetered(actor.organizationId))) return null;
    return { balance: await this.repo.balanceOf(actor.id) };
  }

  // ── The caller's own tokens ────────────────────────────────────────────────

  async mine(actor: Actor, params: { page: number; limit: number }) {
    const organizationId = orgOf(actor);
    const [metered, balance, history] = await Promise.all([
      this.repo.isMetered(organizationId),
      this.repo.balanceOf(actor.id),
      this.repo.history(actor.id, params.page, params.limit),
    ]);
    return {
      data: {
        metered,
        balance,
        history: history.rows,
      },
      meta: buildMetaFromTotal(params.page, params.limit, history.total),
    };
  }

  // Hides the caller's history from their own view. dryRun only counts, so the
  // confirm dialog can say how many entries will go.
  async clearHistory(actor: Actor, dryRun: boolean): Promise<{ count: number }> {
    orgOf(actor);
    return { count: await this.repo.hideHistory(actor.id, dryRun) };
  }

  // ── Administration (ai.managecredits) ──────────────────────────────────────

  async accounts(admin: Actor, params: { search?: string; page: number; limit: number }) {
    assertPermission(admin, "ai.managecredits");
    const { rows, total } = await this.repo.listAccounts(orgOf(admin), params);
    return { data: rows, meta: buildMetaFromTotal(params.page, params.limit, total) };
  }

  async summary(admin: Actor) {
    assertPermission(admin, "ai.managecredits");
    const organizationId = orgOf(admin);
    const [metered, totals] = await Promise.all([this.repo.isMetered(organizationId), this.repo.summary(organizationId)]);
    return { metered, ...totals };
  }

  // Positive tops up; negative corrects, but never below zero.
  async grant(admin: Actor, input: { userId: string; amount: number; note?: string | null }) {
    assertPermission(admin, "ai.managecredits");
    const organizationId = orgOf(admin);
    if (!(await this.repo.isMemberOf(input.userId, organizationId))) {
      throw new AppError("That person isn't on your team", 404);
    }
    // No plan cap on tokens given out: AI runs on the organisation's own key, so
    // how it spreads its tokens across the team is the organisation's call.
    const note = input.note?.trim() || null;
    const audit = this.activity.buildEntry(admin, {
      action: "ai_credits.granted",
      summary: input.amount > 0 ? `Gave ${formatTokens(input.amount)} for AI` : `Took back ${formatTokens(-input.amount)} of AI`,
      entityType: "user",
      entityId: input.userId,
      metadata: { amount: input.amount, note },
    });
    const balance = await this.repo.applyDelta(
      {
        userId: input.userId,
        organizationId,
        delta: input.amount,
        type: input.amount > 0 ? "grant" : "adjustment",
        note,
        actorId: admin.id,
      },
      audit
    );
    if (balance === null) {
      const message = "That would take their balance below zero.";
      throw new AppError(message, 422, [{ field: "amount", message }]);
    }
    return { userId: input.userId, balance };
  }

  async metering(admin: Actor) {
    assertPermission(admin, "ai.managecredits");
    return { metered: await this.repo.isMetered(orgOf(admin)) };
  }

  // On: AI on the organisation's key is taken out of people's token balances.
  // Off: it is free, and balances are left alone.
  async setMetering(admin: Actor, metered: boolean) {
    assertPermission(admin, "ai.managecredits");
    const organizationId = orgOf(admin);
    await this.repo.saveMetered(
      organizationId,
      metered,
      admin.id,
      this.activity.buildEntry(admin, {
        action: "ai_credits.metering_changed",
        summary: metered ? "Started charging AI use on the organisation's key to token balances" : "Stopped charging AI use to token balances",
        entityType: "ai_settings",
        entityId: organizationId,
        metadata: { metered },
      })
    );
    return { metered };
  }
}
