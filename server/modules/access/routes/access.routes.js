// modules/access/routes/access.routes.js
// Roles & access. Reading the catalog and the role list needs role.read;
// every write needs role.manage, which is effectively administrator-level
// because it can grant any permission (see AccessService.assertNoEscalation).
const router = require("express").Router();
const { validate } = require("../../../shared/middleware/validate.middleware");
const { authMiddleware } = require("../../../shared/middleware/auth.middleware");
const { requirePermission, requireAuthenticatedOnly } = require("../../../shared/access/can");
const {
  roleIdParam,
  createRoleSchema,
  updateRoleSchema,
  updateAccessSettingsSchema,
} = require("../validators/access.schema");
const { AccessController } = require("../controllers/access.controller");

// The catalog itself — categories, labels, descriptions and warning notes.
router.get("/permissions", authMiddleware, requirePermission("role.read"), AccessController.catalog);

router.get("/roles", authMiddleware, requirePermission("role.read"), AccessController.fetchRoles);
router.get(
  "/roles/:id",
  authMiddleware,
  requirePermission("role.read"),
  validate(roleIdParam),
  AccessController.fetchRole
);

router.post(
  "/roles",
  authMiddleware,
  requirePermission("role.manage"),
  validate(createRoleSchema),
  AccessController.createRole
);
router.patch(
  "/roles/:id",
  authMiddleware,
  requirePermission("role.manage"),
  validate(updateRoleSchema),
  AccessController.updateRole
);
router.delete(
  "/roles/:id",
  authMiddleware,
  requirePermission("role.manage"),
  validate(roleIdParam),
  AccessController.deleteRole
);

// The organisation's other access rules (e.g. whether reporters may change the
// status of what they reported). Every page that offers such an action reads
// them, so reading needs only a session; changing them is role.manage, like
// changing what a role can do.
router.get(
  "/settings",
  authMiddleware,
  requireAuthenticatedOnly("Pages read their own organisation's rules to decide what to offer"),
  AccessController.fetchSettings
);
router.put(
  "/settings",
  authMiddleware,
  requirePermission("role.manage"),
  validate(updateAccessSettingsSchema),
  AccessController.updateSettings
);

module.exports = router;
