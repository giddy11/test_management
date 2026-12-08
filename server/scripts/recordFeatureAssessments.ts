// Saves Feature Fit assessments written outside the VS Code agent loop (e.g.
// by Claude Code reading the repository) straight into feature_assessments.
//
//   npx tsx scripts/recordFeatureAssessments.ts --project <projectId> --user <userId> \
//        --file scripts/featureImports/<assessments>.js [--hash <git commit read>] [--commit]
//
// Without --commit it validates and prints the scores only (dry run).
//
// Mirrors FeatureAgentService.record: each report is checked with
// featureReportSchema, and score/verdict/quadrant come from computeFit with
// demand from the request's real votes, comments and in-project duplicates.
// Like the importer, it skips the activity-log entry. Re-runnable: a request
// that already has an assessment from this tool version is skipped.
//
// The --file module exports [{ n, title, report }] where `n` is the feature
// request number and related[].n numbers are turned into FR codes.
import "dotenv/config";
import path from "path";
import { Client } from "pg";
import { featureReportSchema } from "../modules/featureAgent/domain/featureAgentPrompt";
import { computeFit, FIT_DIMENSIONS, type FitDimension } from "../modules/featureAgent/domain/featureScore";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { formatReferenceCode } = require("../shared/utils/referenceCode");

const TOOL_VERSION = "claude-code (claude-opus-5-5)";

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
};
const commit = process.argv.includes("--commit");
const projectId = arg("project");
const userId = arg("user");
const file = arg("file");
if (!projectId || !userId || !file) {
  console.error("Usage: npx tsx scripts/recordFeatureAssessments.ts --project <id> --user <userId> --file <list.js> [--commit]");
  process.exit(1);
}

// eslint-disable-next-line @typescript-eslint/no-require-imports
const items: { n: number; title: string; report: any }[] = require(path.resolve(file));

async function main() {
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
    const [user] = (await db.query(`SELECT id, organization_id FROM users WHERE id = $1 AND deleted_at IS NULL`, [userId])).rows;
    const [project] = (await db.query(`SELECT id, name, organization_id FROM projects WHERE id = $1 AND deleted_at IS NULL`, [projectId])).rows;
    if (!user || !project) throw new Error("User or project not found.");
    if (user.organization_id !== project.organization_id) throw new Error("User is not in the project's organisation.");

    const frs = (
      await db.query(
        `SELECT id, request_number, title, created_at, upvote_count, comment_count FROM feature_requests WHERE project_id = $1 AND deleted_at IS NULL`,
        [projectId]
      )
    ).rows;
    const byNumber = new Map(frs.map((f) => [f.request_number, f]));
    const code = (n: number) => {
      const f = byNumber.get(n);
      if (!f) throw new Error(`FR number ${n} is not in this project.`);
      return formatReferenceCode("FR", f.request_number, f.created_at) as string;
    };
    const already = new Set(
      (await db.query(`SELECT feature_request_id FROM feature_assessments WHERE project_id = $1 AND tool_version = $2`, [projectId, TOOL_VERSION])).rows.map(
        (r) => r.feature_request_id
      )
    );

    const rows: any[] = [];
    const problems: string[] = [];
    for (const it of items) {
      const fr = byNumber.get(it.n);
      if (!fr) { problems.push(`#${it.n}: not in project`); continue; }
      if (fr.title.trim() !== it.title.trim()) { problems.push(`#${it.n}: title mismatch ("${fr.title}" vs "${it.title}")`); continue; }
      const related = (it.report.related ?? []).map((x: any) => ({ code: code(x.n), relation: x.relation, why: x.why }));
      const parsed = featureReportSchema.safeParse({ ...it.report, related });
      if (!parsed.success) {
        problems.push(`#${it.n}: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
        continue;
      }
      const agent = parsed.data;
      const duplicateIds = (it.report.related ?? []).filter((x: any) => x.relation === "duplicate").map((x: any) => byNumber.get(x.n)!.id);
      const signals = { votes: fr.upvote_count ?? 0, comments: fr.comment_count ?? 0, duplicates: duplicateIds.length };
      const ratings = Object.fromEntries(FIT_DIMENSIONS.map((d) => [d, agent.ratings[d].score])) as Record<FitDimension, number>;
      const fit = computeFit(ratings, signals);
      rows.push({ fr, agent, fit, signals, skip: already.has(fr.id) });
    }
    if (problems.length) throw new Error("Invalid assessments:\n  " + problems.join("\n  "));

    console.log(`Project: ${project.name}   assessments: ${rows.length}   already recorded: ${rows.filter((r) => r.skip).length}`);
    for (const { fr, fit, skip } of rows) {
      console.log(`  ${code(fr.request_number)}  ${String(fit.score).padStart(3)}  ${fit.verdict.padEnd(11)} ${fit.quadrant.padEnd(9)} ${fr.title}${skip ? "  (skipped)" : ""}`);
    }
    if (!commit) { console.log("\nDry run — nothing written. Re-run with --commit to save."); return; }

    const filesRead = [...new Set(rows.flatMap((r) => r.agent.existingSupport.map((s: any) => s.path)))].sort();
    await db.query("BEGIN");
    let saved = 0;
    for (const { fr, agent, fit, signals, skip } of rows) {
      if (skip) continue;
      await db.query(
        `INSERT INTO feature_assessments
           (feature_request_id, project_id, user_id, score, verdict, quadrant, summary, report, repository, branch, commit_hash, tool_version, duration_ms)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NULL)`,
        [
          fr.id, projectId, userId, fit.score, fit.verdict, fit.quadrant, agent.headline,
          JSON.stringify({
            agent, fit, signals,
            warnings: ["Written by Claude Code from a read of the repository, not by the VS Code agent loop; line numbers were not recorded."],
            filesRead, steps: 0,
          }),
          "giddy11/test_management", "main", arg("hash") ?? null, TOOL_VERSION,
        ]
      );
      saved++;
    }
    await db.query("COMMIT");
    console.log(`\nSaved ${saved} assessments.`);
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await db.end();
  }
}

main().catch((e) => { console.error(e.message); process.exit(1); });
