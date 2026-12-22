// modules/whatsappMessage/controllers/whatsappMessage.controller.js
const { WhatsappMessageService } = require("../services/whatsappMessage.service");
const { ApiResponse } = require("../../../shared/response/apiResponse");

class WhatsappMessageController {
  // GET /whatsapp-messages?type=&id= — how many times, and the latest few.
  static async history(req, res, next) {
    try {
      const { type, id } = req.validated.query;
      const data = await WhatsappMessageService.Instance.getHistory(req.user, { type, id });
      res.status(200).json(ApiResponse.ok("WhatsApp messages fetched", data));
    } catch (err) {
      next(err);
    }
  }

  // GET /whatsapp-messages/recipients?type=&id= — who can be messaged about this item.
  static async recipients(req, res, next) {
    try {
      const { type, id } = req.validated.query;
      const data = await WhatsappMessageService.Instance.getRecipients(req.user, { type, id });
      res.status(200).json(ApiResponse.ok("Recipients fetched", data));
    } catch (err) {
      next(err);
    }
  }

  // GET /whatsapp-messages/contact?type=&id=&userId= — one person's number.
  static async contact(req, res, next) {
    try {
      const { type, id, userId } = req.validated.query;
      const data = await WhatsappMessageService.Instance.getContact(req.user, { type, id }, userId);
      res.status(200).json(ApiResponse.ok("Contact fetched", data));
    } catch (err) {
      next(err);
    }
  }

  // POST /whatsapp-messages
  static async record(req, res, next) {
    try {
      await WhatsappMessageService.Instance.record(req.user, req.validated.body);
      res.status(201).json(ApiResponse.created("WhatsApp message recorded", null));
    } catch (err) {
      next(err);
    }
  }
}

module.exports = { WhatsappMessageController };
