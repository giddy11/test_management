// modules/notification/repositories/notification.repository.js
const { IsNull } = require("typeorm");
const { AppDataSource } = require("../../../infrastructure/database/dataSource");
const { Notification } = require("../entities/notification.entity");
const { buildMeta, getOffset } = require("../../../shared/pagination/paginate");

// `data` is free-form JSON, so a projectId in it is checked before it reaches a uuid cast.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// What a notification's `data` calls each kind of item.
const ITEM_KEYS = { bug: "bugId", feature_request: "requestId", feedback: "feedbackId" };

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

  // projectId → name for the projects a page of notifications points at, in one
  // query. Read when the list is shown, not stored on the notification, so a
  // renamed project reads right and a deleted one simply has no name.
  async projectNames(projectIds) {
    const ids = [...new Set(projectIds.filter((id) => typeof id === "string" && UUID.test(id)))];
    if (!ids.length) return new Map();
    const rows = await AppDataSource.query(
      `SELECT id, name FROM projects WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL`,
      [ids]
    );
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  // An item moved to another project: every notification about it, whoever holds
  // it, is pointed at the new project so opening one lands on the item instead of
  // a project it no longer belongs to. Only notifications still on the project the
  // item LEFT are touched, so the ones the move itself creates (already on the new
  // project) are never rewritten.
  async repointItem(type, itemId, fromProjectId, toProjectId) {
    const key = ITEM_KEYS[type];
    if (!key) throw new Error(`Unknown item type: ${type}`);
    // `key` comes from the fixed table above, never from a request.
    await AppDataSource.query(
      `UPDATE notifications
          SET data = jsonb_set(data, '{projectId}', to_jsonb($3::text))
        WHERE data->>'${key}' = $1 AND data->>'projectId' = $2`,
      [itemId, fromProjectId, toProjectId]
    );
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
