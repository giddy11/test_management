// Migration: convert existing AI balances from credits to tokens.
//
// AiTokenBalances (the migration before this) switched AI balances to model
// tokens and scaled the plan allowances x10,000 (100 credits -> 1,000,000
// tokens). This one applies the same x10,000 to what people already hold, so a
// balance, its ledger and the "given out this month" total stay in step with
// the allowance:
//
//   ai_credit_accounts.balance                   x 10,000
//   ai_credit_transactions.amount, balance_after x 10,000
//
// The three columns become bigint first: the old grant cap was 1,000,000
// credits, and x10,000 of that no longer fits an int. (Application code reads
// them as numbers, so nothing else changes.)
//
// down() divides by 10,000, rounding to the nearest whole credit. That is lossy
// for anything spent as tokens since: use it only to back out straight away.
import type { MigrationInterface, QueryRunner } from "typeorm";

const TOKENS_PER_CREDIT = 10_000;

export class ScaleAiBalances1783800000000 implements MigrationInterface {
  name = "ScaleAiBalances1783800000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "ai_credit_accounts" ALTER COLUMN "balance" TYPE bigint`);
    await q.query(
      `ALTER TABLE "ai_credit_transactions"
         ALTER COLUMN "amount" TYPE bigint,
         ALTER COLUMN "balance_after" TYPE bigint`
    );
    await q.query(`UPDATE "ai_credit_accounts" SET "balance" = "balance" * ${TOKENS_PER_CREDIT}`);
    await q.query(
      `UPDATE "ai_credit_transactions"
          SET "amount" = "amount" * ${TOKENS_PER_CREDIT}, "balance_after" = "balance_after" * ${TOKENS_PER_CREDIT}`
    );
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`UPDATE "ai_credit_accounts" SET "balance" = round("balance"::numeric / ${TOKENS_PER_CREDIT})`);
    await q.query(
      `UPDATE "ai_credit_transactions"
          SET "amount" = round("amount"::numeric / ${TOKENS_PER_CREDIT}),
              "balance_after" = round("balance_after"::numeric / ${TOKENS_PER_CREDIT})`
    );
    await q.query(`ALTER TABLE "ai_credit_accounts" ALTER COLUMN "balance" TYPE int`);
    await q.query(
      `ALTER TABLE "ai_credit_transactions"
         ALTER COLUMN "amount" TYPE int,
         ALTER COLUMN "balance_after" TYPE int`
    );
  }
}
