// modules/flowVideo/repositories/flowVideo.repository.js
const { AppDataSource } = require("../../../infrastructure/database/dataSource");
const { FlowVideo } = require("../entities/flowVideo.entity");

class FlowVideoRepository {
  static Instance = new FlowVideoRepository();

  constructor() {
    this.repo = AppDataSource.getRepository(FlowVideo);
  }

  // A project's videos, newest first, each with the name of who shared it.
  async findByProject(projectId) {
    const rows = await this.repo
      .createQueryBuilder("v")
      .leftJoin("users", "u", "u.id = v.created_by_id")
      .addSelect("u.first_name", "first_name")
      .addSelect("u.last_name", "last_name")
      .where("v.project_id = :projectId", { projectId })
      .orderBy("v.createdAt", "DESC")
      .getRawAndEntities();
    return rows.entities.map((video, i) => ({
      ...video,
      createdByName: [rows.raw[i]?.first_name, rows.raw[i]?.last_name].filter(Boolean).join(" ") || null,
    }));
  }

  async countByProject(projectId) {
    return this.repo.count({ where: { projectId } });
  }

  async findById(id) {
    return this.repo.findOne({ where: { id } });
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
}

module.exports = { FlowVideoRepository };
