// modules/organization/validators/organization.schema.ts
import { z } from "zod";

export const fetchOrganizationsSchema = z.object({
  query: z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    search: z.string().optional(),
  }),
});

export const organizationIdParamSchema = z.object({
  params: z.object({
    organizationId: z.string().uuid(),
  }),
});
