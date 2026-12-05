// src/features/score.ts
// The Feature Fit score, 0–100 — an identical copy of the server's
// modules/featureAgent/domain/featureScore.ts, used to show a result before
// (or without) recording it. The server works the score out again when it is
// recorded, from the agent's ratings and the request's real votes.
import type { FitDimension, FitQuadrant, FitResult, FitVerdict } from "../api/servicedesk4uClient";

export const FIT_DIMENSIONS: FitDimension[] = ["value", "fit", "ease", "safety", "reuse", "clarity"];

export const FIT_WEIGHTS = { value: 30, ease: 20, fit: 15, reuse: 15, demand: 10, safety: 10 };

export interface DemandSignals {
  votes: number;
  comments: number;
  duplicates: number;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const round1 = (n: number) => Math.round(n * 10) / 10;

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

export const VERDICT_LABEL: Record<FitVerdict, string> = {
  build_now: "Build it",
  worth_it: "Worth building",
  maybe_later: "Maybe later",
  not_now: "Not now",
  needs_info: "Needs more detail",
};

export const QUADRANT_LABEL: Record<FitQuadrant, string> = {
  quick_win: "Quick win",
  big_bet: "Big bet",
  fill_in: "Fill-in",
  money_pit: "Money pit",
};
