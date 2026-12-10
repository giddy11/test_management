// modules/notification/validators/notification.schema.js
const { z } = require("zod");

const fetchNotificationsSchema = z.object({
  query: z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    // Which notifications to page through. Filtered here rather than in the
    // browser: the unread ones can be older than a full page of read ones.
    filter: z.enum(["all", "unread", "read"]).default("all"),
  }),
});

const idParamSchema = z.object({
  params: z.object({ id: z.string().uuid() }),
});

module.exports = { fetchNotificationsSchema, idParamSchema };
