// modules/whatsappMessage/routes/whatsappMessage.routes.js
const router = require("express").Router();
const { validate } = require("../../../shared/middleware/validate.middleware");
const { authMiddleware } = require("../../../shared/middleware/auth.middleware");
const { requireProjectAccess } = require("../../../shared/access/can");
const { fetchHistorySchema, fetchContactSchema, recordMessageSchema } = require("../validators/whatsappMessage.schema");
const { WhatsappMessageController } = require("../controllers/whatsappMessage.controller");

// The tally belongs to an item, and who may see or add to it is decided by their
// role IN the item's project (WhatsappMessageService) — the same rule as the item.
const REASON = "WhatsApp messages about an item — decided by role in the project";

router.get("/", authMiddleware, requireProjectAccess(REASON), validate(fetchHistorySchema), WhatsappMessageController.history);
router.get("/recipients", authMiddleware, requireProjectAccess(REASON), validate(fetchHistorySchema), WhatsappMessageController.recipients);
router.get("/contact", authMiddleware, requireProjectAccess(REASON), validate(fetchContactSchema), WhatsappMessageController.contact);
router.post("/", authMiddleware, requireProjectAccess(REASON), validate(recordMessageSchema), WhatsappMessageController.record);

module.exports = router;
