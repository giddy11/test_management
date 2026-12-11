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
      .addSelect("u.last_name", "last_name");
    const rows = await narrow(query).orderBy("v.createdAt", "DESC").getRawAndEntities();
    return rows.entities.map((video, i) => ({
      ...video,
      createdByName: [rows.raw[i]?.first_name, rows.raw[i]?.last_name].filter(Boolean).join(" ") || null,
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
