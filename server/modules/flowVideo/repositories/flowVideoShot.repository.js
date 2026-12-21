// modules/flowVideo/repositories/flowVideoShot.repository.js
// The screenshots taken at each click of a flow video.
const { In } = require("typeorm");
const { AppDataSource } = require("../../../infrastructure/database/dataSource");
const { FlowVideoShot } = require("../entities/flowVideoShot.entity");

class FlowVideoShotRepository {
  static Instance = new FlowVideoShotRepository();

  constructor(ds = AppDataSource) {
    this.repo = ds.getRepository(FlowVideoShot);
  }

  // A video's screenshots, in the order they happened.
  async findByVideo(videoId) {
    return this.repo.find({ where: { flowVideoId: videoId }, order: { atMs: "ASC", createdAt: "ASC" } });
  }

  async countByVideo(videoId) {
    return this.repo.count({ where: { flowVideoId: videoId } });
  }

  // One screenshot of this video (one of another video is never found).
  async findOne(videoId, shotId) {
    return this.repo.findOne({ where: { id: shotId, flowVideoId: videoId } });
  }

  // What deleting these videos' stored pictures needs.
  async publicIdsByVideos(videoIds) {
    if (videoIds.length === 0) return [];
    const rows = await this.repo.find({ select: { imagePublicId: true }, where: { flowVideoId: In(videoIds) } });
    return rows.map((r) => r.imagePublicId);
  }

  async createMany(rows) {
    return this.repo.save(rows.map((r) => this.repo.create(r)));
  }

  async update(id, patch) {
    await this.repo.update(id, patch);
    return this.repo.findOne({ where: { id } });
  }

  async delete(id) {
    await this.repo.delete(id);
  }
}

module.exports = { FlowVideoShotRepository };
