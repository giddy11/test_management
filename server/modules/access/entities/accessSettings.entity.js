// modules/access/entities/accessSettings.entity.js
// An organisation's access rules that sit outside roles: one row per org,
// absent means the defaults (see DEFAULT_ACCESS_SETTINGS in
// accessSettings.service.js). Edited on the Roles & access tab.
const { EntitySchema } = require("typeorm");

const AccessSettings = new EntitySchema({
  name: "AccessSettings",
  tableName: "access_settings",
  columns: {
    organizationId: {
      name: "organization_id",
      type: "uuid",
      primary: true,
    },
    // Whoever reported a bug or submitted a feature request may change its
    // status without leading the project (BugService.manageBug,
    // FeatureRequestService.updateStatus).
    reportersChangeStatus: {
      name: "reporters_change_status",
      type: "boolean",
      default: true,
    },
    updatedById: {
      name: "updated_by_id",
      type: "uuid",
      nullable: true,
    },
    updatedAt: {
      name: "updated_at",
      type: "timestamptz",
      updateDate: true,
    },
  },
});

module.exports = { AccessSettings };
