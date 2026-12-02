// modules/access/repositories/accessSettings.repository.js
const { AppDataSource } = require("../../../infrastructure/database/dataSource");
const { AccessSettings } = require("../entities/accessSettings.entity");

class AccessSettingsRepository {
  static Instance = new AccessSettingsRepository();

  constructor() {
    this.settings = AppDataSource.getRepository(AccessSettings);
  }

  find(organizationId) {
    return this.settings.findOne({ where: { organizationId } });
  }

  save(organizationId, patch) {
    return this.settings.save(this.settings.create({ organizationId, ...patch }));
  }
}

module.exports = { AccessSettingsRepository };
