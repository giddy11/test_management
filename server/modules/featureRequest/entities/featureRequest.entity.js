// modules/featureRequest/entities/featureRequest.entity.js
// Project-scoped — access is governed by ProjectService.assertAccess via the
// project relation, same as TestSuite.
const { EntitySchema } = require("typeorm");
const { enums, FeatureRequestStatus } = require("../../../config/constants");

const FeatureRequest = new EntitySchema({
  name: "FeatureRequest",
  tableName: "feature_requests",
  columns: {
    id: {
      type: "uuid",
      primary: true,
      generated: "uuid",
    },
    projectId: {
      name: "project_id",
      type: "uuid",
    },
    // Human-readable sequential id shown as "FR-014" (see shared/utils/referenceCode)
    // instead of the raw uuid, same idea as Feedback.ticketNumber.
    requestNumber: {
      name: "request_number",
      type: "int",
      generated: "increment",
    },
    title: {
      type: "varchar",
      length: 200,
    },
    description: {
      type: "text",
    },
    status: {
      type: "enum",
      enum: enums.featureRequestStatus,
      default: FeatureRequestStatus.NEW,
    },
    // The status the request was paused from, so resuming can't go earlier than
    // it. Null unless the request is Paused.
    pausedFrom: {
      name: "paused_from",
      type: "varchar",
      length: 30,
      nullable: true,
    },
    category: {
      type: "varchar",
      length: 50,
      nullable: true,
    },
    // Optional free-text module/area of the project the request relates to
    // (e.g. "Billing", "Onboarding") — helps admins route it.
    module: {
      type: "varchar",
      length: 100,
      nullable: true,
    },
    // Optional external URLs the submitter adds for context (design mockups, similar
    // tools, docs, etc.) — same array-column pattern as TestCase.tags.
    referenceLinks: {
      name: "reference_links",
      type: "text",
      array: true,
      nullable: true,
    },
    submittedById: {
      name: "submitted_by_id",
      type: "uuid",
      nullable: true,
    },
    assignedToId: {
      name: "assigned_to_id",
      type: "uuid",
      nullable: true,
    },
    upvoteCount: {
      name: "upvote_count",
      type: "integer",
      default: 0,
    },
    // Denormalized — comments live in Firestore (realtime), not Postgres.
    commentCount: {
      name: "comment_count",
      type: "integer",
      default: 0,
    },
    adminResponse: {
      name: "admin_response",
      type: "text",
      nullable: true,
    },
    statusUpdatedAt: {
      name: "status_updated_at",
      type: "timestamptz",
      nullable: true,
    },
    // SLA tracking — first status change away from "new".
    firstResponseAt: {
      name: "first_response_at",
      type: "timestamptz",
      nullable: true,
    },
    // Set together when status reaches a terminal state (done/rejected);
    // there's no separate "closed" step in the feature-request workflow.
    resolvedAt: {
      name: "resolved_at",
      type: "timestamptz",
      nullable: true,
    },
    closedAt: {
      name: "closed_at",
      type: "timestamptz",
      nullable: true,
    },
    // Explicit work order — 1 is tackled first, then 2, 3, ... NULL means no
    // priority set, and those requests sort after every prioritized one.
    priority: {
      type: "integer",
      nullable: true,
    },
    createdAt: {
      name: "created_at",
      type: "timestamptz",
      createDate: true,
    },
    deletedAt: {
      name: "deleted_at",
      type: "timestamptz",
      deleteDate: true,
      nullable: true,
    },
  },
  relations: {
    project: {
      type: "many-to-one",
      target: "Project",
      joinColumn: { name: "project_id" },
      onDelete: "CASCADE",
    },
    submittedBy: {
      type: "many-to-one",
      target: "User",
      joinColumn: { name: "submitted_by_id" },
      nullable: true,
      onDelete: "SET NULL",
    },
    assignedTo: {
      type: "many-to-one",
      target: "User",
      joinColumn: { name: "assigned_to_id" },
      nullable: true,
      onDelete: "SET NULL",
    },
  },
  indices: [
    { name: "idx_feature_requests_project_status_created", columns: ["projectId", "status", "createdAt"] },
    { name: "idx_feature_requests_submitted_by", columns: ["submittedById"] },
    { name: "idx_feature_requests_assigned_to", columns: ["assignedToId"] },
    { name: "idx_feature_requests_project_upvote_count", columns: ["projectId", "upvoteCount"] },
    { name: "idx_feature_requests_request_number", columns: ["requestNumber"], unique: true },
    { name: "idx_feature_requests_project_priority", columns: ["projectId", "priority"] },
  ],
});

module.exports = { FeatureRequest };
