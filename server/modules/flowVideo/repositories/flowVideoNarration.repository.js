// modules/flowVideo/repositories/flowVideoNarration.repository.js
// The AI narrations of a flow video (one per voice).
const { In, IsNull, Not } = require("typeorm");
const { AppDataSource } = require("../../../infrastructure/database/dataSource");
const { FlowVideoNarration } = require("../entities/flowVideoNarration.entity");

class FlowVideoNarrationRepository {
  static Instance = new FlowVideoNarrationRepository();

  constructor(ds = AppDataSource) {
    this.repo = ds.getRepository(FlowVideoNarration);
  }

  // A video's narrations, oldest first.
  async findByVideo(videoId) {
    return this.repo.find({ where: { flowVideoId: videoId }, order: { createdAt: "ASC" } });
  }

  // The ones that can be played (what a share link shows), one being recorded again included.
  async findPlayableByVideo(videoId) {
    return this.repo.find({ where: { flowVideoId: videoId, audioUrl: Not(IsNull()) }, order: { createdAt: "ASC" } });
  }

  async findById(id) {
    return this.repo.findOne({ where: { id } });
  }

  async findByVideoAndVoice(videoId, voice) {
    return this.repo.findOne({ where: { flowVideoId: videoId, voice } });
  }

  // What deleting these videos' stored audio needs.
  async publicIdsByVideos(videoIds) {
    if (videoIds.length === 0) return [];
    const rows = await this.repo.find({ select: { audioPublicId: true }, where: { flowVideoId: In(videoIds) } });
    return rows.map((r) => r.audioPublicId).filter(Boolean);
  }

  async create(values) {
    return this.repo.save(this.repo.create(values));
  }

  async update(id, patch) {
    await this.repo.update(id, patch);
    return this.repo.findOne({ where: { id } });
  }

  async delete(id) {
    await this.repo.delete(id);
  }
}

module.exports = { FlowVideoNarrationRepository };
