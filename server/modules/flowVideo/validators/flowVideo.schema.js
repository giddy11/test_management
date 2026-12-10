// modules/flowVideo/validators/flowVideo.schema.js
const { z } = require("zod");

const listSchema = z.object({
  query: z.object({ projectId: z.string().uuid() }),
});

const idParamSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
});

// The video itself arrives as a file (multer); these are the form fields next
// to it, so every value is a string.
const createSchema = z.object({
  body: z.object({
    projectId: z.string().uuid(),
    title: z.string().trim().min(1, "Give the video a title").max(200),
    description: z.string().trim().max(2000).optional(),
    pageUrl: z.string().trim().max(500).optional(),
    durationSeconds: z.coerce.number().int().min(0).max(86_400).optional(),
  }),
});

const updateSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z
    .object({
      title: z.string().trim().min(1).max(200).optional(),
      description: z.string().trim().max(2000).nullable().optional(),
    })
    .refine((b) => b.title !== undefined || b.description !== undefined, "Nothing to change"),
});

// Moving a video to the project it should have been shared to.
const moveSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z.object({ projectId: z.string().uuid() }),
});

module.exports = { listSchema, idParamSchema, createSchema, updateSchema, moveSchema };
