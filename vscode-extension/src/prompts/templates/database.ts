// templates/database.ts — "Database Changes": schema, migrations, queries, relationships.
import { rulesFor, step, extra, type CategoryDef } from "../template";

const R = rulesFor("change");

const KIND: Record<string, string> = {
  schema: "a schema change with a migration",
  query: "a query",
  relationship: "the data model and its relationships",
  index: "indexes and query performance",
  data: "a data migration or backfill",
};

export const database: CategoryDef = {
  id: "database",
  label: "Database Changes",
  icon: "🗄️",
  description: "Schema changes, migrations, queries and data relationships, done safely.",
  mode: "change",
  fields: [
    {
      id: "kind",
      label: "Kind of change",
      kind: "select",
      options: [
        { value: "schema", label: "Schema change / migration" },
        { value: "query", label: "Write or fix a query" },
        { value: "relationship", label: "Data model / relationships" },
        { value: "index", label: "Indexes / query performance" },
        { value: "data", label: "Data migration / backfill" },
      ],
    },
    { id: "description", label: "What needs to change", kind: "area", required: true, rows: 4, placeholder: "e.g. orders need a nullable discount_code, and a report of orders by code" },
    { id: "engine", label: "Database and ORM", kind: "text", placeholder: "PostgreSQL + TypeORM (optional; detected if left empty)" },
    { id: "schema", label: "Current schema or query", kind: "code", rows: 4, placeholder: "Relevant tables, entities or SQL (optional)" },
    { id: "constraints", label: "Constraints", kind: "area", rows: 2, placeholder: "e.g. the table has 20M rows; zero downtime" },
  ],
  title: (v) => `Database: ${KIND[v.kind] ?? "change"}`,
  objective: (v, c) =>
    `Make ${KIND[v.kind] ?? "this database change"} as described below${c.focus ? `, in ${c.focus}` : ""}, safely and in the way this project already handles its database.`,
  instructions: (v, c) => [
    R("understand", c, {
      text: "Before changing anything, understand the current data model: find the entities or models, the schema files, the existing migrations and the tool that runs them, and the naming conventions used.",
      short: "Understand the current data model, migrations and conventions first.",
    }),
    R("identify", c, "Identify the tables, relationships, constraints and indexes involved, and every query and piece of code that reads or writes them."),
    R("rootCause", c, "Work out what the data model should be to serve the need, not only the smallest column or query that makes this case work."),
    step("Plan the change before writing it: the new or changed tables, columns, indexes and constraints; nullability and defaults for existing rows; and the order of deployment, so the old and new code both work while the migration runs (add first, migrate data, remove last).", "Plan tables, defaults for existing rows and deploy order before writing."),
    R("implement", c, "Write the migration with the tool and conventions the project already uses (naming, up and down), reversible where the tool allows. Update the models, types, repositories and queries that depend on the change."),
    R("edgeCases", c, "Think about existing data: nulls, duplicates and rows that break a new constraint, large tables (locks, long backfills), time zones and encodings, and concurrent writes."),
    R("reuse", c, "Reuse the project's existing repositories, query helpers and migration patterns. Write queries with parameters, never string-built SQL, and check that their filters and joins are indexed."),
    R("tests", c, "Add tests for the changed queries and repositories, and exercise the migration both up and down on a scratch database."),
    R("runTests", c, "Run the migration and the tests against a local or scratch database only, and report the results. Never run anything against a shared, staging or production database."),
    extra("Show the SQL the migration will run (or the query plan for a new query) so it can be reviewed."),
  ],
  constraints: (v, c) => [
    step("Never connect to a real, shared or production database. Use a local or scratch one, and never read or print connection secrets.", "Only a local or scratch database; never a shared or production one."),
    step("Don't edit a migration that has already been committed or applied; add a new one.", "Don't edit an already-applied migration; add a new one."),
    step("No destructive change (DROP, TRUNCATE, a lossy type change, a delete without a WHERE) without calling it out and offering a safe alternative.", "No destructive change without calling it out first."),
    R("conventions", c),
    R("minimal", c),
  ],
  deliverables: (v, c) => [
    step("The migration files and the code changes."),
    R("filesChanged", c),
    step("The data impact: what happens to existing rows, how long it might take on a large table, and the steps to roll back."),
    step("The test and migration results."),
    R("assumptions", c),
  ],
};
