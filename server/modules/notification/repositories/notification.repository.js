// modules/notification/repositories/notification.repository.js
const { IsNull } = require("typeorm");
const { AppDataSource } = require("../../../infrastructure/database/dataSource");
const { Notification } = require("../entities/notification.entity");
const { buildMeta, getOffset } = require("../../../shared/pagination/paginate");

class NotificationRepository {
  static Instance = new NotificationRepository();

  constructor() {
    this.repo = AppDataSource.getRepository(Notification);
  }

  async createMany(rows) {
    if (!rows.length) return [];
    return this.repo.save(this.repo.create(rows));
  }

  // Map of userId → stored notification_preferences. Read here rather than off
  // the recipient objects, which callers often load as partial rows.
  async findPreferences(userIds) {
    const ids = [...new Set(userIds.filter(Boolean))];
    if (!ids.length) return new Map();
    const rows = await AppDataSource.query(
      `SELECT id, notification_preferences AS prefs FROM users WHERE id = ANY($1::uuid[])`,
      [ids]
    );
    return new Map(rows.map((r) => [r.id, r.prefs]));
  }

  async fetchPaginated({ userId, page = 1, limit = 20, filter = "all" }) {
    const offset = getOffset(page, limit);
    const qb = this.repo
      .createQueryBuilder("n")
      .where("n.user_id = :userId", { userId }) // indexed (user_id, read_at)
      .orderBy("n.createdAt", "DESC")
      .skip(offset)
      .take(limit);
    if (filter === "unread") qb.andWhere("n.read_at IS NULL");
    else if (filter === "read") qb.andWhere("n.read_at IS NOT NULL");

    const total = page === 1 ? await qb.getCount() : 0;
    const data = await qb.getMany();
    return { data, meta: buildMeta(page, limit, total, data.length) };
  }

  async unreadCount(userId) {
    return this.repo.count({ where: { userId, readAt: IsNull() } });
  }

  async markRead(id, userId) {
    await this.repo.update({ id, userId }, { readAt: new Date() });
  }

  async markAllRead(userId) {
    await this.repo.update({ userId, readAt: IsNull() }, { readAt: new Date() });
  }
}

module.exports = { NotificationRepository };
