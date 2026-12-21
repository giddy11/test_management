// modules/flowVideo/repositories/flowVideo.repository.js
const { In } = require("typeorm");
const { AppDataSource } = require("../../../infrastructure/database/dataSource");
const { FlowVideo } = require("../entities/flowVideo.entity");

class FlowVideoRepository {
  static Instance = new FlowVideoRepository();

  constructor() {
    this.repo = AppDataSource.getRepository(FlowVideo);
  }

  // Videos newest first, each with the name of who shared it. `narrow` adds the
  // conditions that pick which ones.
  async withSharer(narrow) {
    const query = this.repo
      .createQueryBuilder("v")
      .leftJoin("users", "u", "u.id = v.created_by_id")
      .addSelect("u.first_name", "first_name")
      .addSelect("u.last_name", "last_name")
      // How many people it was shared with by email (the list marks shared videos).
      .addSelect("(SELECT COUNT(*) FROM flow_video_invites i WHERE i.flow_video_id = v.id)", "invite_count")
      // Whether there is a transcript, without sending it with every video.
      .addSelect("(v.transcript IS NOT NULL AND v.transcript <> '')", "has_transcript")
      .addSelect("(v.user_flow IS NOT NULL)", "has_user_flow")
      // How many click screenshots it has (the pictures are fetched when someone opens it).
      .addSelect("(SELECT COUNT(*) FROM flow_video_shots s WHERE s.flow_video_id = v.id)", "shot_count");
    const rows = await narrow(query).orderBy("v.createdAt", "DESC").getRawAndEntities();
    return rows.entities.map((video, i) => ({
      ...video,
      createdByName: [rows.raw[i]?.first_name, rows.raw[i]?.last_name].filter(Boolean).join(" ") || null,
      inviteCount: Number(rows.raw[i]?.invite_count) || 0,
      hasTranscript: Boolean(rows.raw[i]?.has_transcript),
      hasUserFlow: Boolean(rows.raw[i]?.has_user_flow),
      shotCount: Number(rows.raw[i]?.shot_count) || 0,
    }));
  }

  // A project's videos, newest first, each with the name of who shared it.
  async findByProject(projectId) {
    return this.withSharer((q) => q.where("v.project_id = :projectId", { projectId }));
  }

  // The project's videos linked to one bug, feature request or ticket (a video
  // from another project never counts, whatever the link says).
  async findLinkedTo(itemType, itemId, projectId) {
    return this.withSharer((q) =>
      q
        .innerJoin("flow_video_links", "l", "l.flow_video_id = v.id AND l.item_type = :itemType AND l.item_id = :itemId", { itemType, itemId })
        .where("v.project_id = :projectId", { projectId })
    );
  }

  async countByProject(projectId) {
    return this.repo.count({ where: { projectId } });
  }

  async findById(id) {
    return this.repo.findOne({ where: { id } });
  }

  // The video's transcript (null when it has none).
  async findTranscript(id) {
    const rows = await this.repo.query(`SELECT transcript FROM flow_videos WHERE id = $1`, [id]);
    return rows[0]?.transcript || null;
  }

  // The user flow written from the transcript (null when none was).
  async findUserFlow(id) {
    const rows = await this.repo.query(`SELECT user_flow FROM flow_videos WHERE id = $1`, [id]);
    return rows[0]?.user_flow ?? null;
  }

  // The video behind an "anyone with the link" address. A video whose link was
  // turned off has no token, so it is never found here.
  async findByShareToken(token) {
    return this.repo.findOne({ where: { shareToken: token, shareAccess: "anyone" } });
  }

  // The name of whoever shared it, for the page the link opens.
  async findSharerName(id) {
    const rows = await this.repo.query(
      `SELECT NULLIF(TRIM(CONCAT(u.first_name, ' ', COALESCE(u.last_name, ''))), '') AS name
         FROM flow_videos v LEFT JOIN users u ON u.id = v.created_by_id WHERE v.id = $1`,
      [id]
    );
    return rows[0]?.name ?? null;
  }

  // The ones of `ids` that are in this project (a video of another project is left out).
  async findInProject(projectId, ids) {
    return this.repo.find({ where: { projectId, id: In(ids) } });
  }

  async create(row) {
    return this.repo.save(this.repo.create(row));
  }

  async update(id, patch) {
    await this.repo.update(id, patch);
    return this.findById(id);
  }

  async delete(id) {
    await this.repo.delete(id);
  }

  // Their links go with them (the foreign key cascades).
  async deleteMany(ids) {
    if (ids.length) await this.repo.delete(ids);
  }
}

module.exports = { FlowVideoRepository };
