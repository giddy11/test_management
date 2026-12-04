// Migration: AI balances are now counted in model tokens.
//
// Before: a balance was a number of "credits" and an admin priced each feature
// in credits per request (ai_settings.credit_prices), charged up front.
// Now: a balance is a number of model tokens, and a finished request takes what
// it actually used (input + output). There are no per-feature prices, so the
// only setting left is whether the organisation meters AI use at all.
//
//   ai_settings.metered         true = AI on the organisation's key is taken out of
//                               balances. Organisations that had set a price keep
//                               metering on; everyone else stays free, as before.
//   plan_entitlements.limits    the monthly allowance an organisation may give out
//                               (ai_credits_monthly) was a count of credits; saved
//                               values are scaled by 10,000 into tokens (100 -> 1M,
//                               matching the new defaults in planCatalog.ts).
//
//   pricing_settings.content   the landing page's saved pricing. Its "AI credits each
//                               month" row (and its unlimited wording) now say tokens.
//                               Only the exact built-in wording is rewritten; anything
//                               the platform owner reworded is left as written. The
//                               numbers on the cards come from the plan limits above.
//
// Not touched: existing balances and ledger rows. They keep their numbers, now
// read as tokens, so an admin re-grants what people should have. The old
// credit_prices column is left in place, unread.
import type { MigrationInterface, QueryRunner } from "typeorm";

const TOKENS_PER_CREDIT = 10_000;

// Rewrites the text of the saved pricing's AI limit row, only where it still
// holds the built-in wording. `from` / `to` are the label and unlimited wording.
const renameAiBenefit = (from: { label: string; unlimited: string }, to: { label: string; unlimited: string }) => `
  UPDATE "pricing_settings"
     SET "content" = jsonb_set("content", '{benefits}', COALESCE((
           SELECT jsonb_agg(
                    CASE WHEN b->>'limit' = 'ai_credits_monthly'
                         THEN b
                              || CASE WHEN b->>'label' = '${from.label}'
                                      THEN jsonb_build_object('label', '${to.label}') ELSE '{}'::jsonb END
                              || CASE WHEN b->>'unlimitedLabel' = '${from.unlimited}'
                                      THEN jsonb_build_object('unlimitedLabel', '${to.unlimited}') ELSE '{}'::jsonb END
                         ELSE b END
                    ORDER BY ord)
             FROM jsonb_array_elements("content"->'benefits') WITH ORDINALITY AS t(b, ord)
         ), "content"->'benefits'))
   WHERE jsonb_typeof("content"->'benefits') = 'array'`;

const CREDITS = { label: "AI credits each month", unlimited: "Unlimited AI credits" };
const TOKENS = { label: "AI tokens each month", unlimited: "Unlimited AI tokens" };

export class AiTokenBalances1783790000000 implements MigrationInterface {
  name = "AiTokenBalances1783790000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "ai_settings" ADD COLUMN IF NOT EXISTS "metered" boolean NOT NULL DEFAULT false`);
    await q.query(`UPDATE "ai_settings" SET "metered" = true WHERE "credit_prices" <> '{}'::jsonb`);
    await q.query(
      `UPDATE "plan_entitlements"
          SET "limits" = jsonb_set("limits", '{ai_credits_monthly}',
                to_jsonb(("limits"->>'ai_credits_monthly')::bigint * ${TOKENS_PER_CREDIT}))
        WHERE jsonb_typeof("limits"->'ai_credits_monthly') = 'number'`
    );
    await q.query(renameAiBenefit(CREDITS, TOKENS));
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(renameAiBenefit(TOKENS, CREDITS));
    await q.query(
      `UPDATE "plan_entitlements"
          SET "limits" = jsonb_set("limits", '{ai_credits_monthly}',
                to_jsonb(("limits"->>'ai_credits_monthly')::bigint / ${TOKENS_PER_CREDIT}))
        WHERE jsonb_typeof("limits"->'ai_credits_monthly') = 'number'`
    );
    await q.query(`ALTER TABLE "ai_settings" DROP COLUMN IF EXISTS "metered"`);
  }
}
