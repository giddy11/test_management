// modules/whatsappMessage/validators/whatsappMessage.schema.js
const { z } = require("zod");
const { enums } = require("../../../config/constants");

const itemType = z.enum(enums.ticketType);

// What the sender was after — mirrors the client's draft purposes.
const PURPOSES = ["details", "update", "assigned", "progress", "look", "input"];

// GET /whatsapp-messages?type=&id= — the tally on one item.
const fetchHistorySchema = z.object({
  query: z.object({
    type: itemType,
    id: z.string().uuid(),
  }),
});

// GET /whatsapp-messages/contact — one person's number; userId is left out for
// whoever sent a ticket in.
const fetchContactSchema = z.object({
  query: z.object({
    type: itemType,
    id: z.string().uuid(),
    userId: z.string().uuid().optional(),
  }),
});

// POST /whatsapp-messages — someone opened WhatsApp with a draft about an item.
const recordMessageSchema = z.object({
  body: z.object({
    type: itemType,
    id: z.string().uuid(),
    recipientUserId: z.string().uuid().nullable().optional(),
    recipientName: z.string().trim().max(200).nullable().optional(),
    purpose: z.enum(PURPOSES),
  }),
});

module.exports = { fetchHistorySchema, fetchContactSchema, recordMessageSchema };
