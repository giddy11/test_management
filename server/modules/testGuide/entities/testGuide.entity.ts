// modules/testGuide/entities/testGuide.entity.ts
// A testing guide: a step-by-step walkthrough a tester follows from the first
// screen to the last ("Log in as the owner… ✅ you should see… 🚫 you should
// not be able to…"). Written by people or generated from the codebase by the
// ServiceDesk4u VS Code extension, then reviewed and published by the project lead.
//
// Three tables:
//   - test_guides: the guide itself. `content` is the structured body
//     (personas, setup, sections → checks → items), validated on the way in by
//     validators/testGuideContent.schema.ts.
//   - test_guide_assignees: who was asked to test it (whole guide or some sections).
//   - test_guide_checks: each tester's own progress, one row per check they
//     marked "done" or "issue". A check is the unit a tester ticks off
//     (e.g. "1.2 Admin and co-owner").
import { EntitySchema } from "typeorm";

export const TEST_GUIDE_STATUSES = ["draft", "published"] as const;
export type TestGuideStatus = (typeof TEST_GUIDE_STATUSES)[number];

export const TEST_GUIDE_CHECK_STATUSES = ["done", "issue"] as const;
export type TestGuideCheckStatus = (typeof TEST_GUIDE_CHECK_STATUSES)[number];

export interface TestGuide {
  id: string;
  projectId: string;
  title: string;
  feature: string | null;
  status: TestGuideStatus;
  content: object; // TestGuideContent, typed in the validator
  source: object | null; // TestGuideSource: where a generated guide came from
  drift: object | null; // GuideDrift: the last check for code changes since it was written
  checkCount: number;
  createdById: string;
  updatedById: string | null;
  publishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
  project?: object;
  createdBy?: object;
}

export interface TestGuideCheck {
  guideId: string;
  userId: string;
  checkId: string;
  status: TestGuideCheckStatus;
  note: string | null;
  bugId: string | null; // the bug filed from this issue
  featureRequestId: string | null; // the feature request filed from this step
  updatedAt: Date;
  guide?: object;
  user?: object;
}

// Someone asked to test a guide: all of it (sectionIds null) or some sections.
export interface TestGuideAssignee {
  guideId: string;
  userId: string;
  sectionIds: string[] | null;
  dueDate: string | null; // YYYY-MM-DD
  assignedById: string | null;
  createdAt: Date;
  updatedAt: Date;
  guide?: object;
  user?: object;
}

const TestGuide = new EntitySchema<TestGuide>({
  name: "TestGuide",
  tableName: "test_guides",
  columns: {
    id: { type: "uuid", primary: true, generated: "uuid" },
    projectId: { name: "project_id", type: "uuid" },
    title: { type: "varchar", length: 200 },
    feature: { type: "varchar", length: 200, nullable: true },
    status: { type: "varchar", length: 20, default: "draft" },
    content: { type: "jsonb" },
    source: { type: "jsonb", nullable: true },
    drift: { type: "jsonb", nullable: true },
    checkCount: { name: "check_count", type: "int", default: 0 },
    createdById: { name: "created_by_id", type: "uuid" },
    updatedById: { name: "updated_by_id", type: "uuid", nullable: true },
    publishedAt: { name: "published_at", type: "timestamptz", nullable: true },
    createdAt: { name: "created_at", type: "timestamptz", createDate: true },
    updatedAt: { name: "updated_at", type: "timestamptz", updateDate: true },
    deletedAt: { name: "deleted_at", type: "timestamptz", nullable: true, deleteDate: true },
  },
  checks: [{ name: "chk_test_guides_status", expression: `"status" IN ('draft', 'published')` }],
  relations: {
    project: { type: "many-to-one", target: "Project", joinColumn: { name: "project_id" }, onDelete: "CASCADE" },
    createdBy: { type: "many-to-one", target: "User", joinColumn: { name: "created_by_id" }, onDelete: "CASCADE" },
  },
  indices: [{ name: "idx_test_guides_project_status_created", columns: ["projectId", "status", "createdAt"] }],
});

const TestGuideCheck = new EntitySchema<TestGuideCheck>({
  name: "TestGuideCheck",
  tableName: "test_guide_checks",
  columns: {
    guideId: { name: "guide_id", type: "uuid", primary: true },
    userId: { name: "user_id", type: "uuid", primary: true },
    checkId: { name: "check_id", type: "varchar", length: 64, primary: true },
    status: { type: "varchar", length: 10 },
    note: { type: "varchar", length: 2000, nullable: true },
    bugId: { name: "bug_id", type: "uuid", nullable: true },
    featureRequestId: { name: "feature_request_id", type: "uuid", nullable: true },
    updatedAt: { name: "updated_at", type: "timestamptz", updateDate: true },
  },
  checks: [{ name: "chk_test_guide_checks_status", expression: `"status" IN ('done', 'issue')` }],
  relations: {
    guide: { type: "many-to-one", target: "TestGuide", joinColumn: { name: "guide_id" }, onDelete: "CASCADE" },
    user: { type: "many-to-one", target: "User", joinColumn: { name: "user_id" }, onDelete: "CASCADE" },
  },
  indices: [{ name: "idx_test_guide_checks_guide_updated", columns: ["guideId", "updatedAt"] }],
});

const TestGuideAssignee = new EntitySchema<TestGuideAssignee>({
  name: "TestGuideAssignee",
  tableName: "test_guide_assignees",
  columns: {
    guideId: { name: "guide_id", type: "uuid", primary: true },
    userId: { name: "user_id", type: "uuid", primary: true },
    sectionIds: { name: "section_ids", type: "jsonb", nullable: true },
    dueDate: { name: "due_date", type: "date", nullable: true },
    assignedById: { name: "assigned_by_id", type: "uuid", nullable: true },
    createdAt: { name: "created_at", type: "timestamptz", createDate: true },
    updatedAt: { name: "updated_at", type: "timestamptz", updateDate: true },
  },
  relations: {
    guide: { type: "many-to-one", target: "TestGuide", joinColumn: { name: "guide_id" }, onDelete: "CASCADE" },
    user: { type: "many-to-one", target: "User", joinColumn: { name: "user_id" }, onDelete: "CASCADE" },
  },
  indices: [{ name: "idx_test_guide_assignees_user", columns: ["userId"] }],
});

export { TestGuide, TestGuideCheck, TestGuideAssignee };
