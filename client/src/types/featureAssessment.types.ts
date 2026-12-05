// types/featureAssessment.types.ts — Feature Fit analyses of feature requests,
// run from the ServiceDesk4u VS Code extension against the product's code.
// The score, verdict and quadrant are worked out by the server from the
// agent's ratings and the request's real votes.

export type FitDimension = "value" | "fit" | "ease" | "safety" | "reuse" | "clarity"
export type FitVerdict = "build_now" | "worth_it" | "maybe_later" | "not_now" | "needs_info"
export type FitQuadrant = "quick_win" | "big_bet" | "fill_in" | "money_pit"

export interface FeatureFitReport {
  headline: string
  summary: string
  ratings: Record<FitDimension, { score: number; reason: string }>
  size: "XS" | "S" | "M" | "L" | "XL"
  estimate: string
  userStory: string
  acceptanceCriteria: string[]
  existingSupport: { path: string; line: number | null; what: string }[]
  plan: { step: string; files: string[] }[]
  files: { path: string; change: "new" | "edit"; why: string }[]
  risks: string[]
  openQuestions: string[]
  related: { code: string; relation: "duplicate" | "builds_on" | "unlocks" | "conflicts"; why: string }[]
  alternatives: string[]
  wow: string
}

export interface FeatureFit {
  score: number
  verdict: FitVerdict
  quadrant: FitQuadrant
  demand: number
  impact: number
  ease: number
}

export interface FeatureAssessment {
  id: string
  featureRequestId: string
  score: number
  verdict: FitVerdict
  quadrant: FitQuadrant
  summary: string
  report: {
    agent?: FeatureFitReport
    fit?: FeatureFit
    signals?: { votes: number; comments: number; duplicates: number }
    warnings?: string[]
    filesRead?: string[]
    steps?: number
  }
  repository: string | null
  branch: string | null
  commitHash: string | null
  toolVersion: string | null
  durationMs: number | null
  createdAt: string
  user: { id: string; name: string } | null
}

// The latest analysis of each request in a project.
export interface LatestFeatureAssessment {
  featureRequestId: string
  referenceCode: string
  title: string
  votes: number
  score: number
  verdict: FitVerdict
  quadrant: FitQuadrant
  summary: string
  impact: number | null
  ease: number | null
  size: string | null
  createdAt: string
  userName: string | null
}
