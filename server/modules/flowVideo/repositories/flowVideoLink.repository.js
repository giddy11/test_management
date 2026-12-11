// modules/flowVideo/repositories/flowVideoLink.repository.js
// The links between flow videos and the bugs, feature requests and tickets they
// show. Reads join the name of whoever linked; writes go through the repository.
// Resolving the item on the other end (it lives in one of three tables) is
// TicketLinkRepository.resolveTickets, which also hides what the organisation
// can't see.
const { AppDataSource } = require("../../../infrastructure/database/dataSource");
const { FlowVideoLink } = require("../entities/flowVideoLink.entity");

const SELECT = `
  SELECT l.id, l.flow_video_id, l.item_type, l.item_id, l.created_by_id, l.created_at,
         NULLIF(TRIM(CONCAT(u.first_name, ' ', COALESCE(u.last_name, ''))), '') AS created_by_name
    FROM flow_video_links l
    LEFT JOIN users u ON u.id = l.created_by_id`;

function toLink(row) {
  return {
    id: row.id,
    flowVideoId: row.flow_video_id,
    itemType: row.item_type,
    itemId: row.item_id,
    createdById: row.created_by_id ?? null,
    createdAt: row.created_at,
    createdByName: row.created_by_name ?? null,
  };
}

class FlowVideoLinkRepository {
  static Instance = new FlowVideoLinkRepository();

  constructor(ds = AppDataSource) {
    this.ds = ds;
    this.repo = ds.getRepository(FlowVideoLink);
  }

  // Every link on these videos, oldest first.
  async findByVideoIds(videoIds) {
    if (videoIds.length === 0) return [];
    const rows = await this.ds.query(`${SELECT} WHERE l.flow_video_id = ANY($1::uuid[]) ORDER BY l.created_at ASC`, [videoIds]);
    return rows.map(toLink);
  }

  async findById(id) {
    const rows = await this.ds.query(`${SELECT} WHERE l.id = $1`, [id]);
    return rows[0] ? toLink(rows[0]) : null;
  }

  async findBetween(flowVideoId, itemType, itemId) {
    const rows = await this.ds.query(
      `${SELECT} WHERE l.flow_video_id = $1 AND l.item_type = $2 AND l.item_id = $3 LIMIT 1`,
      [flowVideoId, itemType, itemId]
    );
    return rows[0] ? toLink(rows[0]) : null;
  }

  async create({ flowVideoId, itemType, itemId, createdById }) {
    const saved = await this.repo.save(this.repo.create({ flowVideoId, itemType, itemId, createdById }));
    return this.findById(saved.id);
  }

  async delete(id) {
    await this.repo.delete({ id });
  }

  // All of a video's links; how many there were.
  async deleteByVideo(flowVideoId) {
    const result = await this.repo.delete({ flowVideoId });
    return result.affected ?? 0;
  }
}

module.exports = { FlowVideoLinkRepository };
