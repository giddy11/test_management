// Migration: whether a project's customers may report from the ServiceDesk4u
// browser extension without an account (FeedbackService.setFeedbackLink).
// Off for every existing project: the team lead switches it on.
import type { MigrationInterface, QueryRunner } from "typeorm";

export class AddProjectExtensionReports1783880000000 implements MigrationInterface {
  name = "AddProjectExtensionReports1783880000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "extension_reports_enabled" boolean NOT NULL DEFAULT false`
    );
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "projects" DROP COLUMN IF EXISTS "extension_reports_enabled"`);
  }
}
