// modules/flowVideo/entities/flowVideoNarration.entity.js
// A flow video's transcript read aloud in one AI voice. See the AddFlowVideoNarrations
// migration for what each column holds.
const { EntitySchema } = require("typeorm");

const FlowVideoNarration = new EntitySchema({
  name: "FlowVideoNarration",
  tableName: "flow_video_narrations",
  columns: {
    id: { type: "uuid", primary: true, generated: "uuid" },
    flowVideoId: { name: "flow_video_id", type: "uuid" },
    voice: { type: "varchar", length: 40 },
    status: { type: "varchar", length: 12, default: "working" },
    error: { type: "varchar", length: 300, nullable: true },
    note: { type: "varchar", length: 300, nullable: true },
    linesTotal: { name: "lines_total", type: "int", default: 0 },
    linesDone: { name: "lines_done", type: "int", default: 0 },
    audioUrl: { name: "audio_url", type: "text", nullable: true },
    audioPublicId: { name: "audio_public_id", type: "varchar", length: 255, nullable: true },
    bytes: { type: "int", default: 0 },
    durationMs: { name: "duration_ms", type: "int", nullable: true },
    transcriptHash: { name: "transcript_hash", type: "varchar", length: 64 },
    provider: { type: "varchar", length: 20, nullable: true },
    model: { type: "varchar", length: 80, nullable: true },
    createdById: { name: "created_by_id", type: "uuid", nullable: true },
    createdAt: { name: "created_at", type: "timestamptz", createDate: true },
    updatedAt: { name: "updated_at", type: "timestamptz", updateDate: true },
  },
  relations: {
    video: { type: "many-to-one", target: "FlowVideo", joinColumn: { name: "flow_video_id" }, onDelete: "CASCADE" },
  },
  indices: [{ name: "uq_flow_video_narrations_video_voice", columns: ["flowVideoId", "voice"], unique: true }],
});

module.exports = { FlowVideoNarration };
