// modules/featureAgent/domain/featureScore.ts
// The Feature Fit score: how worth building a feature request is, 0–100.
//
// The agent rates five things from the code and the request (1 = poor, 5 =
// great): value, fit, ease, safety, reuse, plus clarity (is the request clear
// enough to build?). Demand is NOT the agent's call: it comes from the votes
// and comments people left, and from other requests asking for the same thing.
// The score, verdict and quadrant are worked out here from those numbers, so
// the agent can't simply declare a feature "awesome" — and the server works
// them out again when a result is recorded, whatever the client sent.
//
// The extension keeps an identical copy (src/features/score.ts).

export const FIT_DIMENSIONS = ["value", "fit", "ease", "safety", "reuse", "clarity"] as const;
export type FitDimension = (typeof FIT_DIMENSIONS)[number];

// How much each counts in the score. Clarity isn't weighted: a vague request
// is "needs more detail" whatever it would score.
export const FIT_WEIGHTS: Record<Exclude<FitDimension, "clarity"> | "demand", number> = {
  value: 30,
  ease: 20,
  fit: 15,
  reuse: 15,
  demand: 10,
  safety: 10,
};

export const FIT_VERDICTS = ["build_now", "worth_it", "maybe_later", "not_now", "needs_info"] as const;
export type FitVerdict = (typeof FIT_VERDICTS)[number];

// Value against cost, like a product team's 2×2.
export const FIT_QUADRANTS = ["quick_win", "big_bet", "fill_in", "money_pit"] as const;
export type FitQuadrant = (typeof FIT_QUADRANTS)[number];

export interface DemandSignals {
  votes: number;
  comments: number;
  // Other requests in the project the agent found asking for the same thing.
  duplicates: number;
}

export interface FitResult {
  score: number; // 0–100
  verdict: FitVerdict;
  quadrant: FitQuadrant;
  demand: number; // 1–5, from the signals
  impact: number; // 1–5, value and demand
  ease: number; // 1–5, effort and risk
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const round1 = (n: number) => Math.round(n * 10) / 10;

// 0 signals → 1; 1 → 2; 3 → 3; 7 → 4; 15 or more → 5.
export function demandFrom(s: DemandSignals): number {
  const weight = Math.max(0, s.votes) + Math.max(0, s.comments) / 2 + Math.max(0, s.duplicates) * 2;
  return clamp(1 + Math.floor(Math.log2(1 + weight)), 1, 5);
}

export function computeFit(ratings: Record<FitDimension, number>, signals: DemandSignals): FitResult {
  const r = (d: FitDimension) => clamp(Math.round(ratings[d] ?? 1), 1, 5);
  const demand = demandFrom(signals);
  const part = (rating: number, weight: number) => (weight * (rating - 1)) / 4;
  const score = Math.round(
    part(r("value"), FIT_WEIGHTS.value) +
      part(r("ease"), FIT_WEIGHTS.ease) +
      part(r("fit"), FIT_WEIGHTS.fit) +
      part(r("reuse"), FIT_WEIGHTS.reuse) +
      part(demand, FIT_WEIGHTS.demand) +
      part(r("safety"), FIT_WEIGHTS.safety)
  );
  const impact = round1(r("value") * 0.7 + demand * 0.3);
  const ease = round1(r("ease") * 0.7 + r("safety") * 0.3);
  const quadrant: FitQuadrant = impact >= 3 ? (ease >= 3 ? "quick_win" : "big_bet") : ease >= 3 ? "fill_in" : "money_pit";
  const verdict: FitVerdict =
    r("clarity") <= 2 ? "needs_info" : score >= 80 ? "build_now" : score >= 65 ? "worth_it" : score >= 45 ? "maybe_later" : "not_now";
  return { score, verdict, quadrant, demand, impact, ease };
}
