// Bulk-imports feature requests into a project straight in Postgres — for
// loading a whole feature list without typing each one into the UI.
//
//   node scripts/importFeatureRequests.js --project <projectId> --submitter <userId> \
//        --file scripts/featureImports/<list>.js [--commit]
//
// Without --commit it only prints what it would insert (dry run).
//
// The --file module exports an array of
//   { title, description, category?, module?, priority? }
//
// Mirrors FeatureRequestService.createFeatureRequest (status "new" plus its first
// feature_request_status_history row) but deliberately skips the per-request
// "new feature request" in-app/email notifications — a bulk load would otherwise
// send one email per item to every org admin and project member.
// Re-runnable: titles already in the project (case-insensitive) are skipped.
// `priority` is relative to the list and is placed after the project's current
// highest priority, so existing work order is never reshuffled.
//
// Uses the DB_* settings from server/.env.
require("dotenv").config();
const path = require("path");
const { Client } = require("pg");
const { FeatureRequestStatus } = require("../config/constants");

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
};
const commit = process.argv.includes("--commit");
const projectId = arg("project");
const submitterId = arg("submitter");
const file = arg("file");

if (!projectId || !submitterId || !file) {
  console.error("Usage: node scripts/importFeatureRequests.js --project <id> --submitter <userId> --file <list.js> [--commit]");
  process.exit(1);
}

const items = require(path.resolve(file));

function validate(list) {
  const problems = [];
  const seen = new Set();
  list.forEach((it, i) => {
    const at = `#${i + 1} "${it.title}"`;
    if (!it.title || it.title.length > 200) problems.push(`${at}: title must be 1-200 chars`);
    if (!it.description || it.description.length > 3000) problems.push(`${at}: description must be 1-3000 chars (${it.description?.length})`);
    if (it.category && it.category.length > 50) problems.push(`${at}: category over 50 chars`);
    if (it.module && it.module.length > 100) problems.push(`${at}: module over 100 chars`);
    if (it.priority != null && !(Number.isInteger(it.priority) && it.priority >= 1)) problems.push(`${at}: priority must be a positive integer`);
    const key = it.title?.trim().toLowerCase();
    if (seen.has(key)) problems.push(`${at}: duplicate title in the list`);
    seen.add(key);
  });
  return problems;
}

(async () => {
  const problems = validate(items);
  if (problems.length) {
    console.error("Invalid list:\n  " + problems.join("\n  "));
    process.exit(1);
  }

  const db = new Client({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 5432),
    user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    ssl: process.env.DB_SSL === "true" ? { rejectUnauthorized: false } : false,
  });
  await db.connect();
  try {
    const [project] = (
      await db.query(`SELECT id, name, organization_id FROM projects WHERE id = $1 AND deleted_at IS NULL`, [projectId])
    ).rows;
    if (!project) throw new Error(`Project ${projectId} not found.`);

    const [submitter] = (
      await db.query(`SELECT id, first_name, last_name, organization_id FROM users WHERE id = $1 AND deleted_at IS NULL`, [submitterId])
    ).rows;
    if (!submitter) throw new Error(`User ${submitterId} not found.`);
    if (submitter.organization_id !== project.organization_id) {
      throw new Error(`${submitter.first_name} ${submitter.last_name} is not in the project's organisation.`);
    }

    const existing = new Set(
      (
        await db.query(`SELECT lower(trim(title)) AS t FROM feature_requests WHERE project_id = $1 AND deleted_at IS NULL`, [projectId])
      ).rows.map((r) => r.t)
    );
    const [{ max }] = (
      await db.query(`SELECT coalesce(max(priority), 0)::int AS max FROM feature_requests WHERE project_id = $1 AND deleted_at IS NULL`, [projectId])
    ).rows;

    const todo = items.filter((it) => !existing.has(it.title.trim().toLowerCase()));
    const skipped = items.length - todo.length;

    console.log(`Project:   ${project.name} (${project.id})`);
    console.log(`Submitter: ${submitter.first_name} ${(submitter.last_name || "").trim()} (${submitter.id})`);
    console.log(`To insert: ${todo.length}   already present (skipped): ${skipped}   priority offset: ${max}`);
    for (const it of todo) {
      console.log(`  - [${it.module ?? "-"}] ${it.title}${it.priority != null ? `  (priority ${it.priority + max})` : ""}`);
    }

    if (!commit) {
      console.log("\nDry run — nothing written. Re-run with --commit to insert.");
      return;
    }
    if (!todo.length) return;

    await db.query("BEGIN");
    const created = [];
    for (const it of todo) {
      const [fr] = (
        await db.query(
          `INSERT INTO feature_requests (project_id, title, description, status, category, module, submitted_by_id, priority)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING id, request_number, created_at`,
          [
            projectId,
            it.title.trim(),
            it.description,
            FeatureRequestStatus.NEW,
            it.category ?? null,
            it.module ?? null,
            submitterId,
            it.priority != null ? it.priority + max : null,
          ]
        )
      ).rows;
      await db.query(
        `INSERT INTO feature_request_status_history (feature_request_id, status, entered_at, actor_id) VALUES ($1, $2, $3, $4)`,
        [fr.id, FeatureRequestStatus.NEW, fr.created_at, submitterId]
      );
      created.push(fr);
    }
    await db.query("COMMIT");
    console.log(`\nInserted ${created.length} feature requests (numbers ${created[0].request_number}–${created.at(-1).request_number}).`);
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await db.end();
  }
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
