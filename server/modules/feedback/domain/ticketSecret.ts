// modules/feedback/domain/ticketSecret.ts
// Stateless proof of ownership for a ticket filed from the browser extension:
// the server signs (id, submitterEmail) with HMAC-SHA256 when the customer
// sends a report, and the extension stores that receipt locally. Later, the
// customer can see their extension tickets, read/reply to conversations, and
// rate resolved tickets right inside the extension without an emailed OTP code
// — and without needing any database column or migration.
import { createHmac, timingSafeEqual } from "node:crypto";

const { env } = require("../../../config/env");

const CONTEXT = "sd4u:extension-ticket:v1";

export function signTicketSecret(feedbackId: string, submitterEmail: string): string {
  return createHmac("sha256", env.jwt.refreshSecret)
    .update(`${CONTEXT}:${feedbackId}:${submitterEmail.trim().toLowerCase()}`)
    .digest("base64url");
}

export function verifyTicketSecret(feedbackId: string, submitterEmail: string, candidate: string): boolean {
  if (!candidate || candidate.length > 128) return false;
  const expected = Buffer.from(signTicketSecret(feedbackId, submitterEmail), "utf8");
  const actual = Buffer.from(candidate, "utf8");
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}
