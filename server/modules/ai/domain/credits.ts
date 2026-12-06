// modules/ai/domain/credits.ts
// The seam between AiService and token balances. A balance is a number of model
// tokens (input + output, as the provider reports them). AiService asks to
// start a request BEFORE calling the provider — refused when the person has
// none left — and settles AFTER it succeeds, when the real usage is known. A
// request that fails costs nothing.
import type { Actor } from "../../../shared/types/actor";
import type { AiFeature } from "./features";

export interface AiCharge {
  // Takes the tokens a finished request actually used, never below a zero
  // balance (a request that overshoots what is left costs only what is left).
  // Returns how many tokens were taken. Never throws (failures are logged).
  settle(tokens: number): Promise<number>;
}

export interface AiCreditCharger {
  // null = nothing to settle (the organisation doesn't meter AI use).
  // Throws AiRequestError(402, "no_credits") when the balance is empty, unless
  // allowEmpty: then the request runs and settles whatever is left (maybe 0).
  charge(actor: Actor, feature: AiFeature, context: { projectId?: string | null; allowEmpty?: boolean }): Promise<AiCharge | null>;
  // null = no metering in this organisation.
  statusFor(actor: Actor): Promise<{ balance: number } | null>;
}

// Every request free. Handy in tests, and for wiring without metering.
export const NO_CREDITS: AiCreditCharger = {
  charge: async () => null,
  statusFor: async () => null,
};

export const MAX_CREDIT_GRANT = 100_000_000;

export const formatTokens = (n: number) => `${n.toLocaleString("en-US")} token${Math.abs(n) === 1 ? "" : "s"}`;
