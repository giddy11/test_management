// modules/project/validators/project.schema.ts
import { z } from "zod";
import { MAX_PROJECT_PLACES, normalizeRepository, normalizeSite } from "../domain/projectPlaces";

const { ProjectMemberRole } = require("../../../config/constants");

const memberSchema = z.object({
  userId: z.string().uuid(),
  role: z
    .enum([ProjectMemberRole.MEMBER, ProjectMemberRole.TEAM_LEAD])
    .default(ProjectMemberRole.MEMBER),
});

// E.164 (e.g. "+2348012345678") — same format used elsewhere in the app.
const supportWhatsappNumberSchema = z.string().regex(/^\+[1-9]\d{6,14}$/, "Invalid phone number").nullable().optional();

// Websites or git repositories, as people type them; stored normalised and
// without duplicates (domain/projectPlaces.ts).
const placeList = (normalize: (s: string) => string | null, what: string) =>
  z
    .array(z.string().trim().min(1).max(300))
    .max(MAX_PROJECT_PLACES, `At most ${MAX_PROJECT_PLACES} ${what}s`)
    .transform((list, ctx) => {
      const out: string[] = [];
      for (const raw of list) {
        const place = normalize(raw);
        if (!place) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: `"${raw.slice(0, 80)}" isn't a valid ${what}` });
          return z.NEVER;
        }
        if (!out.includes(place)) out.push(place);
      }
      return out;
    });
const sitesSchema = placeList(normalizeSite, "website").optional();
const repositoriesSchema = placeList(normalizeRepository, "repository").optional();

export const createProjectSchema = z.object({
  body: z.object({
    name: z.string().min(1).max(200),
    description: z.string().max(2000).optional(),
    members: z.array(memberSchema).max(100).optional(),
    sites: sitesSchema,
    repositories: repositoriesSchema,
  }),
});

export const updateProjectSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z
    .object({
      name: z.string().min(1).max(200).optional(),
      description: z.string().max(2000).nullable().optional(),
      members: z.array(memberSchema).max(100).optional(),
      supportWhatsappNumber: supportWhatsappNumberSchema,
      sites: sitesSchema,
      repositories: repositoriesSchema,
    })
    .refine((b) => Object.keys(b).length > 0, {
      message: "At least one field must be provided",
    }),
});

// GET /projects/match: the page address or git remote to pick a project for.
export const matchProjectSchema = z.object({
  query: z
    .object({
      site: z.string().trim().min(1).max(2000).optional(),
      repository: z.string().trim().min(1).max(500).optional(),
    })
    .refine((q) => q.site || q.repository, { message: "Give a site or a repository" }),
});

export const idParamSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
});

export const fetchProjectsSchema = z.object({
  query: z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    search: z.string().optional(),
    // How the projects list is ordered and narrowed (ProjectService.fetchProjects).
    sort: z.enum(["attention", "activity", "name", "newest"]).default("newest"),
    show: z.enum(["all", "attention", "quiet"]).default("all"),
    // The viewer's pinned projects (kept in their browser), listed first.
    pinned: z
      .string()
      .optional()
      .transform((s) => (s ? s.split(",").filter((id) => z.string().uuid().safeParse(id).success).slice(0, 50) : [])),
  }),
});
