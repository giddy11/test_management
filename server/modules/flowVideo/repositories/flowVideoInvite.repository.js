// modules/flowVideo/repositories/flowVideoInvite.repository.js
// The people a flow video was shared with by email. Reads join the name of whoever
// invited them; writes go through the repository.
const { AppDataSource } = require("../../../infrastructure/database/dataSource");
const { FlowVideoInvite } = require("../entities/flowVideoInvite.entity");

const SELECT = `
  SELECT i.id, i.flow_video_id, i.email, i.token, i.invited_by_id, i.created_at,
         i.last_sent_at, i.last_viewed_at, i.view_count,
         NULLIF(TRIM(CONCAT(u.first_name, ' ', COALESCE(u.last_name, ''))), '') AS invited_by_name
    FROM flow_video_invites i
    LEFT JOIN users u ON u.id = i.invited_by_id`;

function toInvite(row) {
  return {
    id: row.id,
    flowVideoId: row.flow_video_id,
    email: row.email,
    token: row.token,
    invitedById: row.invited_by_id ?? null,
    invitedByName: row.invited_by_name ?? null,
    createdAt: row.created_at,
    lastSentAt: row.last_sent_at ?? null,
    lastViewedAt: row.last_viewed_at ?? null,
    viewCount: Number(row.view_count) || 0,
  };
}

class FlowVideoInviteRepository {
  static Instance = new FlowVideoInviteRepository();

  constructor(ds = AppDataSource) {
    this.ds = ds;
    this.repo = ds.getRepository(FlowVideoInvite);
  }

  // A video's invites, oldest first.
  async findByVideo(flowVideoId) {
    const rows = await this.ds.query(`${SELECT} WHERE i.flow_video_id = $1 ORDER BY i.created_at ASC`, [flowVideoId]);
    return rows.map(toInvite);
  }

  async findById(id) {
    const rows = await this.ds.query(`${SELECT} WHERE i.id = $1`, [id]);
    return rows[0] ? toInvite(rows[0]) : null;
  }

  async findByToken(token) {
    const rows = await this.ds.query(`${SELECT} WHERE i.token = $1`, [token]);
    return rows[0] ? toInvite(rows[0]) : null;
  }

  async countByVideo(flowVideoId) {
    return this.repo.count({ where: { flowVideoId } });
  }

  // Which of these (lower-cased) addresses the video was already shared with.
  async findByEmails(flowVideoId, emails) {
    if (emails.length === 0) return [];
    const rows = await this.ds.query(`${SELECT} WHERE i.flow_video_id = $1 AND i.email = ANY($2::text[])`, [flowVideoId, emails]);
    return rows.map(toInvite);
  }

  async create({ flowVideoId, email, token, invitedById }) {
    const saved = await this.repo.save(this.repo.create({ flowVideoId, email, token, invitedById }));
    return this.findById(saved.id);
  }

  // The email went out (again).
  async markSent(id) {
    await this.repo.update(id, { lastSentAt: () => "now()" });
  }

  // They opened their link. One statement, so two opens at once both count.
  async recordView(id) {
    await this.ds.query(`UPDATE flow_video_invites SET view_count = view_count + 1, last_viewed_at = now() WHERE id = $1`, [id]);
  }

  async delete(id) {
    await this.repo.delete({ id });
  }
}

module.exports = { FlowVideoInviteRepository };
