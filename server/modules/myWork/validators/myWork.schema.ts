// modules/myWork/validators/myWork.schema.ts
import { z } from "zod";
import { WORK_KINDS, WORK_SIDES, WORK_STATES } from "../repositories/myWork.repository";

export const listMyWorkSchema = z.object({
  query: z.object({
    side: z.enum(WORK_SIDES).default("assigned"),
    kind: z.enum(WORK_KINDS).optional(),
    state: z.enum(WORK_STATES).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }),
});
