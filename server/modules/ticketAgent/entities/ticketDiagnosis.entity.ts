// modules/ticketAgent/entities/ticketDiagnosis.entity.ts
// One code diagnosis of a customer ticket, run from the VS Code extension
// against the developer's code: what the ticket really is (a bug, how the
// product works, a setup problem, a missing feature, or not enough to tell),
// how sure the agent was, what to do next, and the full report as JSON
// (evidence, the drafted reply to the customer, a drafted bug or feature
// request, and the existing tickets it matches — checked by the server).
//
// Recording one never changes the ticket or emails anyone.
import { EntitySchema } from "typeorm";
import {
  TICKET_CONFIDENCE,
  TICKET_DIAGNOSES,
  TICKET_NEXT_STEPS,
  type TicketConfidence,
  type TicketDiagnosis as Diagnosis,
  type TicketNextStep,
} from "../domain/ticketAgentPrompt";

export interface TicketDiagnosis {
  id: string;
  feedbackId: string;
  projectId: string;
  userId: string | null;
  diagnosis: Diagnosis;
  confidence: TicketConfidence;
  nextStep: TicketNextStep;
  summary: string;
  report: Record<string, unknown>;
  repository: string | null;
  branch: string | null;
  commitHash: string | null;
  toolVersion: string | null;
  durationMs: number | null;
  createdAt: Date;
  feedback?: object;
  project?: object;
  user?: object;
}

const list = (values: readonly string[]) => values.map((v) => `'${v}'`).join(", ");

export const TicketDiagnosisEntity = new EntitySchema<TicketDiagnosis>({
  name: "TicketDiagnosis",
  tableName: "ticket_diagnoses",
  columns: {
    id: { type: "uuid", primary: true, generated: "uuid" },
    feedbackId: { name: "feedback_id", type: "uuid" },
    projectId: { name: "project_id", type: "uuid" },
    userId: { name: "user_id", type: "uuid", nullable: true },
    diagnosis: { type: "varchar", length: 30 },
    confidence: { type: "varchar", length: 10 },
    nextStep: { name: "next_step", type: "varchar", length: 30 },
    summary: { type: "text", default: "" },
    report: { type: "jsonb", default: () => "'{}'::jsonb" },
    repository: { type: "varchar", length: 200, nullable: true },
    branch: { type: "varchar", length: 200, nullable: true },
    commitHash: { name: "commit_hash", type: "varchar", length: 40, nullable: true },
    toolVersion: { name: "tool_version", type: "varchar", length: 60, nullable: true },
    durationMs: { name: "duration_ms", type: "int", nullable: true },
    createdAt: { name: "created_at", type: "timestamptz", createDate: true },
  },
  checks: [
    { name: "chk_ticket_diagnoses_diagnosis", expression: `"diagnosis" IN (${list(TICKET_DIAGNOSES)})` },
    { name: "chk_ticket_diagnoses_confidence", expression: `"confidence" IN (${list(TICKET_CONFIDENCE)})` },
    { name: "chk_ticket_diagnoses_next_step", expression: `"next_step" IN (${list(TICKET_NEXT_STEPS)})` },
  ],
  relations: {
    feedback: { type: "many-to-one", target: "Feedback", joinColumn: { name: "feedback_id" }, onDelete: "CASCADE" },
    project: { type: "many-to-one", target: "Project", joinColumn: { name: "project_id" }, onDelete: "CASCADE" },
    user: { type: "many-to-one", target: "User", joinColumn: { name: "user_id" }, nullable: true, onDelete: "SET NULL" },
  },
  indices: [
    { name: "idx_ticket_diagnoses_feedback_created", columns: ["feedbackId", "createdAt"] },
    { name: "idx_ticket_diagnoses_project_created", columns: ["projectId", "createdAt"] },
  ],
});
