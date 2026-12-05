// modules/myWork/routes/myWork.routes.ts
import { MyWorkController } from "../controllers/myWork.controller";
import { listMyWorkSchema } from "../validators/myWork.schema";

const router = require("express").Router();
const { validate } = require("../../../shared/middleware/validate.middleware");
const { authMiddleware } = require("../../../shared/middleware/auth.middleware");
const { requireAuthenticatedOnly } = require("../../../shared/access/can");

// Anyone signed in; each person only ever gets their own items, and only from
// the kinds their permissions let them open (see MyWorkService.scopeOf).
const ownWorkOnly = requireAuthenticatedOnly("Each user only gets their own assigned and reported items");

router.get("/summary", authMiddleware, ownWorkOnly, MyWorkController.summary);
router.get("/", authMiddleware, ownWorkOnly, validate(listMyWorkSchema), MyWorkController.list);

module.exports = router;
