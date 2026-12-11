// modules/flowVideo/entities/flowVideoLink.entity.js
// A flow video linked to a bug, feature request or ticket that it shows. See the
// AddFlowVideoLinks migration for why the item side has no foreign key.
const { EntitySchema } = require("typeorm");

const FlowVideoLink = new EntitySchema({
  name: "FlowVideoLink",
  tableName: "flow_video_links",
  columns: {
    id: { type: "uuid", primary: true, generated: "uuid" },
    flowVideoId: { name: "flow_video_id", type: "uuid" },
    // 'bug' | 'feature_request' | 'feedback'
    itemType: { name: "item_type", type: "varchar", length: 20 },
    itemId: { name: "item_id", type: "uuid" },
    createdById: { name: "created_by_id", type: "uuid", nullable: true },
    createdAt: { name: "created_at", type: "timestamptz", createDate: true },
  },
  relations: {
    video: { type: "many-to-one", target: "FlowVideo", joinColumn: { name: "flow_video_id" }, onDelete: "CASCADE" },
  },
  indices: [
    { name: "uq_flow_video_links_pair", columns: ["flowVideoId", "itemType", "itemId"], unique: true },
    { name: "idx_flow_video_links_item", columns: ["itemType", "itemId"] },
  ],
});

module.exports = { FlowVideoLink };
