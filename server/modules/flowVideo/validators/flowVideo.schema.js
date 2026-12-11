// modules/flowVideo/validators/flowVideo.schema.js
const { z } = require("zod");
const { enums } = require("../../../config/constants");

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

// POST /flow-videos/bulk-delete — several of one project's videos at once. A
// project keeps at most 100, so that is the most it can hold to delete.
const bulkDeleteSchema = z.object({
  body: z.object({
    projectId: z.string().uuid(),
    ids: z.array(z.string().uuid()).min(1).max(100),
  }),
});

// What a video can be linked to: a bug, a feature request or a ticket.
const itemType = z.enum(enums.ticketType);

// POST /flow-videos/:id/links — this video shows that item.
const addLinkSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
  body: z.object({ itemType, itemId: z.string().uuid() }),
});

const removeLinkSchema = z.object({
  params: z.object({ id: z.string().uuid(), linkId: z.string().uuid() }),
});

// GET /flow-videos/linked?type=&id= — the videos on one bug, feature request or ticket.
const linkedSchema = z.object({
  query: z.object({ type: itemType, id: z.string().uuid() }),
});

module.exports = {
  listSchema,
  idParamSchema,
  createSchema,
  updateSchema,
  moveSchema,
  bulkDeleteSchema,
  addLinkSchema,
  removeLinkSchema,
  linkedSchema,
};
