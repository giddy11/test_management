// Migration: where each project lives — its websites and git repositories
// (modules/project/domain/projectPlaces.ts). The browser and VS Code
// extensions use them to pick the project and to warn before filing in the
// wrong one; "Run with AI" only acts on the listed websites. Empty = not set.
import type { MigrationInterface, QueryRunner } from "typeorm";

export class AddProjectSitesAndRepositories1783850000000 implements MigrationInterface {
  name = "AddProjectSitesAndRepositories1783850000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "sites" text[] NOT NULL DEFAULT '{}'`);
    await q.query(`ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "repositories" text[] NOT NULL DEFAULT '{}'`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "projects" DROP COLUMN IF EXISTS "repositories"`);
    await q.query(`ALTER TABLE "projects" DROP COLUMN IF EXISTS "sites"`);
  }
}
