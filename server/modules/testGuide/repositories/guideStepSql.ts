// modules/testGuide/repositories/guideStepSql.ts
// SQL fragments for counting testing-guide steps in a query, shared by the
// dashboard and the projects list.
//
// A guide's steps (checks) live in its `content` JSON: sections[].checks[].id.
// sectionsOf / checksOf expand them into rows, tolerating a body that isn't
// the expected shape.
//
// A step's state is its LATEST mark from anyone (as in release readiness):
// Done = passed; an issue = failing, or "retest" once the bug filed from it is
// fixed (FIXED_BUG); no mark = untested.

export const sectionsOf = (alias: string): string =>
  `jsonb_array_elements(CASE WHEN jsonb_typeof(${alias}.content->'sections') = 'array' THEN ${alias}.content->'sections' ELSE '[]'::jsonb END)`;

export const checksOf = (section: string): string =>
  `jsonb_array_elements(CASE WHEN jsonb_typeof(${section}->'checks') = 'array' THEN ${section}->'checks' ELSE '[]'::jsonb END)`;

const nonEmpty = (json: string) => `(CASE WHEN jsonb_typeof(${json}) = 'array' THEN jsonb_array_length(${json}) ELSE 0 END > 0)`;

// The code changed since the guide was written: the same rule the guides list
// uses for its "Code changed" badge.
export const needsUpdate = (alias: string): string =>
  `(${nonEmpty(`${alias}.drift->'affectedChecks'`)} OR ${nonEmpty(`${alias}.drift->'changedFiles'`)})`;

// Bug statuses that turn a step marked as an issue into one waiting for a retest.
export const FIXED_BUG = `('Fixed', 'Verified', 'Closed')`;
