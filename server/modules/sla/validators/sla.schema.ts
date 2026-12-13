// modules/sla/validators/sla.schema.ts
import { z } from "zod";

const { enums } = require("../../../config/constants");

// Unified stage keys — the product-tier lifecycle plus the IT tier's extra
// terminal state (a company ticket still in its IT queue reports its
// supportStatus as its stage; see SlaRepository's `stage` column), plus bug
// and feature-request statuses (their `stage` is just their raw status).
export const SLA_STAGES: string[] = [
  ...new Set([...enums.feedbackStatus, ...enums.supportStatus, ...enums.bugStatus, ...enums.featureRequestStatus]),
];

// An issue's very first stage (feedback: "logged", bugs: "Open", feature
// requests: "new") can never pause — see updateSlaSettingsSchema. Nor is the Paused
// status itself offered: it stops the clock for everyone, always (see
// ALWAYS_PAUSED_STAGES in sla.repository), so there is nothing to choose.
export const PAUSABLE_SLA_STAGES: string[] = SLA_STAGES.filter(
  (s) => !["logged", "Open", "new", "Paused", "paused"].includes(s)
);

export const SLA_SOURCES = ["ticket", "bug", "feature_request"] as const;

// Severity filter also accepts "unset" — tickets IT support hasn't escalated
// (or direct submissions) carry no severity and fall under the default target.
export const SLA_SEVERITY_FILTERS: string[] = [...enums.feedbackSeverity, "unset"];

export const SLA_METRICS = [
  "all",
  "open",
  "resolved",
  "closed",
  "breached",
  "compliant",
  "judged",
  "pending",
  "awaiting_response",
  "first_response_breached",
  "resolution_breached",
] as const;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD");

// Shared by every analytics endpoint — every figure on the dashboard and the
// drill-down list are computed over the same filtered ticket set.
const filterFields = {
  from: isoDate.optional(),
  to: isoDate.optional(),
  projectId: z.string().uuid().optional(),
  clientCompanyId: z.string().uuid().optional(),
  status: z.enum(SLA_STAGES as [string, ...string[]]).optional(),
  severity: z.enum(SLA_SEVERITY_FILTERS as [string, ...string[]]).optional(),
  type: z.enum(enums.feedbackType).optional(),
  source: z.enum(SLA_SOURCES).optional(),
  // Product-team member the ticket is assigned to.
  assigneeId: z.string().uuid().optional(),
  // IT support engineer the ticket is routed to.
  supporterId: z.string().uuid().optional(),
  search: z.string().trim().max(200).optional(),
};

// /sla/filters: narrows the dropdown options themselves to one project (the
// SLA tab embedded in a project's own page) — distinct from slaFiltersSchema,
// whose `projectId` narrows the analytics, not the filter lists.
export const slaFilterOptionsSchema = z.object({
  query: z.object({
    projectId: z.string().uuid().optional(),
  }),
});

export const slaFiltersSchema = z.object({
  query: z
    .object({
      ...filterFields,
      interval: z.enum(["day", "week", "month", "year"]).optional(),
    })
    .refine((q) => !q.from || !q.to || q.from <= q.to, {
      message: "'from' must be on or before 'to'",
      path: ["from"],
    }),
});

export const slaTicketsSchema = z.object({
  query: z
    .object({
      ...filterFields,
      metric: z.enum(SLA_METRICS).default("all"),
      sort: z.enum(["newest", "oldest", "longest_waiting"]).default("newest"),
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(20),
      // A row of "Most recurring issues": only the reports in that group. The key
      // is opaque to the client — it is handed back exactly as the overview gave it.
      recurringKey: z.string().min(1).max(400).optional(),
    })
    .refine((q) => !q.from || !q.to || q.from <= q.to, {
      message: "'from' must be on or before 'to'",
      path: ["from"],
    }),
});

const targetSchema = z.object({
  // Fractions of an hour are allowed (e.g. 0.5 = 30 minutes).
  firstResponseHours: z.number().positive().max(24 * 365),
  resolutionHours: z.number().positive().max(24 * 365),
});

// What happens when an open issue runs past a target: level 1 at the due time,
// then levels 2 and 3 at these percentages of the target past due (the same rule
// as IT requests). Contacts hear about 2 and 3; none picked = the SLA administrators.
const escalationSchema = z
  .object({
    enabled: z.boolean(),
    level2Pct: z.number().int().min(1).max(1000),
    level3Pct: z.number().int().min(1).max(1000),
    contactIds: z.array(z.string().uuid()).max(20).transform((ids) => [...new Set(ids)]),
  })
  .refine((v) => v.level3Pct > v.level2Pct, {
    message: "The third escalation must come after the second",
    path: ["level3Pct"],
  });

export const updateSlaSettingsSchema = z.object({
  body: z.object({
    targets: z.object({
      default: targetSchema,
      low: targetSchema,
      medium: targetSchema,
      high: targetSchema,
      critical: targetSchema,
    }),
    // Bugs are judged by priority (Urgent counts as "critical"), so they have
    // no "default" row. Null = follow the ticket targets.
    bugTargets: z
      .object({
        low: targetSchema,
        medium: targetSchema,
        high: targetSchema,
        critical: targetSchema,
      })
      .nullable()
      .default(null),
    // Feature requests have no severity, so one target covers them all.
    featureRequestTarget: targetSchema.nullable().default(null),
    // An issue's very first stage (feedback: "logged", bugs: "Open",
    // feature requests: "new") can never pause — nothing has happened yet,
    // so pausing there would hide the wait the SLA exists to measure.
    // Capped at the number of pausable stages (not a fixed number) so that
    // ticking every box across tickets, bugs and feature requests is valid.
    pausedStatuses: z
      .array(z.enum(PAUSABLE_SLA_STAGES as [string, ...string[]]))
      .max(PAUSABLE_SLA_STAGES.length)
      .default([]),
    // Omitted = leave the organisation's escalation as it is.
    escalation: escalationSchema.optional(),
  }),
});

export type SlaFilterOptionsQuery = z.infer<typeof slaFilterOptionsSchema>["query"];
export type SlaFilters = z.infer<typeof slaFiltersSchema>["query"];
export type SlaTicketsQuery = z.infer<typeof slaTicketsSchema>["query"];
export type UpdateSlaSettingsBody = z.infer<typeof updateSlaSettingsSchema>["body"];
