// modules/featureAgent/entities/featureAssessment.entity.ts
// One Feature Fit analysis of a feature request, run from the VS Code
// extension against the developer's code: the score, verdict and quadrant
// (worked out by the server from the agent's ratings and the real votes), and
// the full analysis as JSON (ratings with reasons, plan, files, acceptance
// criteria, risks, questions, related requests).
//
// Recording one never changes the feature request itself.
import { EntitySchema } from "typeorm";
import { FIT_QUADRANTS, FIT_VERDICTS, type FitQuadrant, type FitVerdict } from "../domain/featureScore";

export interface FeatureAssessment {
  id: string;
  featureRequestId: string;
  projectId: string;
  userId: string | null;
  score: number;
  verdict: FitVerdict;
  quadrant: FitQuadrant;
  summary: string;
  report: Record<string, unknown>;
  repository: string | null;
  branch: string | null;
  commitHash: string | null;
  toolVersion: string | null;
  durationMs: number | null;
  createdAt: Date;
  featureRequest?: object;
  project?: object;
  user?: object;
}

const list = (values: readonly string[]) => values.map((v) => `'${v}'`).join(", ");

export const FeatureAssessmentEntity = new EntitySchema<FeatureAssessment>({
  name: "FeatureAssessment",
  tableName: "feature_assessments",
  columns: {
    id: { type: "uuid", primary: true, generated: "uuid" },
    featureRequestId: { name: "feature_request_id", type: "uuid" },
    projectId: { name: "project_id", type: "uuid" },
    userId: { name: "user_id", type: "uuid", nullable: true },
    score: { type: "smallint" },
    verdict: { type: "varchar", length: 20 },
    quadrant: { type: "varchar", length: 20 },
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
    { name: "chk_feature_assessments_score", expression: `"score" BETWEEN 0 AND 100` },
    { name: "chk_feature_assessments_verdict", expression: `"verdict" IN (${list(FIT_VERDICTS)})` },
    { name: "chk_feature_assessments_quadrant", expression: `"quadrant" IN (${list(FIT_QUADRANTS)})` },
  ],
  relations: {
    featureRequest: { type: "many-to-one", target: "FeatureRequest", joinColumn: { name: "feature_request_id" }, onDelete: "CASCADE" },
    project: { type: "many-to-one", target: "Project", joinColumn: { name: "project_id" }, onDelete: "CASCADE" },
    user: { type: "many-to-one", target: "User", joinColumn: { name: "user_id" }, nullable: true, onDelete: "SET NULL" },
  },
  indices: [
    { name: "idx_feature_assessments_request_created", columns: ["featureRequestId", "createdAt"] },
    { name: "idx_feature_assessments_project_created", columns: ["projectId", "createdAt"] },
  ],
});
