// modules/flowVideo/entities/flowVideoShot.entity.js
// The screenshot taken at one click while a flow video was recorded. See the
// AddFlowVideoShots migration for what each column holds.
const { EntitySchema } = require("typeorm");

const FlowVideoShot = new EntitySchema({
  name: "FlowVideoShot",
  tableName: "flow_video_shots",
  columns: {
    id: { type: "uuid", primary: true, generated: "uuid" },
    flowVideoId: { name: "flow_video_id", type: "uuid" },
    atMs: { name: "at_ms", type: "int", default: 0 },
    imageUrl: { name: "image_url", type: "text" },
    imagePublicId: { name: "image_public_id", type: "varchar", length: 255 },
    width: { type: "int", default: 0 },
    height: { type: "int", default: 0 },
    bytes: { type: "int", default: 0 },
    clickX: { name: "click_x", type: "float", nullable: true },
    clickY: { name: "click_y", type: "float", nullable: true },
    label: { type: "varchar", length: 200, default: "" },
    pageUrl: { name: "page_url", type: "varchar", length: 500, nullable: true },
    createdAt: { name: "created_at", type: "timestamptz", createDate: true },
  },
  relations: {
    video: { type: "many-to-one", target: "FlowVideo", joinColumn: { name: "flow_video_id" }, onDelete: "CASCADE" },
  },
  indices: [{ name: "idx_flow_video_shots_video", columns: ["flowVideoId", "atMs"] }],
});

module.exports = { FlowVideoShot };
