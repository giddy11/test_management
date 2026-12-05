// types/ticketDiagnosis.types.ts — code diagnoses of customer tickets, run
// from the ServiceDesk4u VS Code extension against the product's code. The
// tickets a diagnosis matches are checked by the server against the project's
// real bugs and feature requests.

export type TicketDiagnosisKind = "bug" | "works_as_designed" | "configuration" | "feature_gap" | "needs_info"
export type TicketConfidence = "low" | "medium" | "high"
export type TicketNextStep = "create_bug" | "link_existing" | "create_feature_request" | "reply" | "ask_customer"

export interface TicketReport {
  diagnosis: TicketDiagnosisKind
  confidence: TicketConfidence
  headline: string
  summary: string
  cause: string
  evidence: { path: string; line: number | null; what: string }[]
  matches: { code: string; why: string }[]
  customerReply: string
  workaround: string
  missingInfo: string[]
  nextStep: TicketNextStep
  bugDraft: { title: string; severity: string; priority: string } | null
  featureDraft: { title: string } | null
}

export interface MatchedTicket {
  type: "bug" | "feature_request"
  id: string
  referenceCode: string
  title: string
  status: string
}

export interface TicketDiagnosis {
  id: string
  feedbackId: string
  diagnosis: TicketDiagnosisKind
  confidence: TicketConfidence
  nextStep: TicketNextStep
  summary: string
  report: {
    agent?: TicketReport
    matched?: MatchedTicket[]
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

// The latest diagnosis of each ticket in a project.
export interface LatestTicketDiagnosis {
  feedbackId: string
  diagnosis: TicketDiagnosisKind
  confidence: TicketConfidence
  nextStep: TicketNextStep
  summary: string
  match: { type: "bug" | "feature_request"; id: string; referenceCode: string } | null
  createdAt: string
  userName: string | null
}
