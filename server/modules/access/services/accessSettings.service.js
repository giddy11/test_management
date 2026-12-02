// modules/access/services/accessSettings.service.js
// An organisation's access rules that roles can't express, because they turn on
// who a person is to a record (its reporter) rather than on what role they
// hold. Anyone signed in may read them, since pages use them to decide what to
// offer. Changing them needs role.manage (see access.routes.js).
const { AccessSettingsRepository } = require("../repositories/accessSettings.repository");
const { ActivityService } = require("../../activity/services/activity.service");
const { AppError } = require("../../../shared/errors/AppError");

// What an organisation gets before an administrator has saved anything.
const DEFAULT_ACCESS_SETTINGS = Object.freeze({ reportersChangeStatus: true });

function toView(row) {
  if (!row) return { ...DEFAULT_ACCESS_SETTINGS, updatedAt: null };
  return {
    reportersChangeStatus: row.reportersChangeStatus,
    updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : null,
  };
}

function orgOf(actor) {
  if (!actor.organizationId) throw new AppError("You are not part of an organisation", 403);
  return actor.organizationId;
}

class AccessSettingsService {
  static Instance = new AccessSettingsService();

  constructor(repo = AccessSettingsRepository.Instance, activity = ActivityService.Instance) {
    this.repo = repo;
    this.activity = activity;
  }

  async get(actor) {
    return toView(await this.repo.find(orgOf(actor)));
  }

  // Whether reporters in this organisation may move the status of what they
  // reported. Asked by BugService and FeatureRequestService.
  async reportersCanChangeStatus(organizationId) {
    if (!organizationId) return DEFAULT_ACCESS_SETTINGS.reportersChangeStatus;
    const row = await this.repo.find(organizationId);
    return row ? row.reportersChangeStatus : DEFAULT_ACCESS_SETTINGS.reportersChangeStatus;
  }

  async update(actor, { reportersChangeStatus }) {
    const organizationId = orgOf(actor);
    const before = toView(await this.repo.find(organizationId));
    const row = await this.repo.save(organizationId, { reportersChangeStatus, updatedById: actor.id });
    if (before.reportersChangeStatus !== reportersChangeStatus) {
      this.activity.log(actor, {
        action: "access.settings_updated",
        entityType: "access_settings",
        entityId: null,
        summary: reportersChangeStatus
          ? "Let reporters change the status of the bugs and feature requests they raised"
          : "Stopped reporters changing the status of the bugs and feature requests they raised",
        metadata: {
          before: { reportersChangeStatus: before.reportersChangeStatus },
          after: { reportersChangeStatus },
        },
      });
    }
    return toView(row);
  }
}

module.exports = { AccessSettingsService, DEFAULT_ACCESS_SETTINGS };
