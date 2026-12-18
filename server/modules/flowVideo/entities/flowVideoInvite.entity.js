// modules/flowVideo/entities/flowVideoInvite.entity.js
// Someone outside the organisation a flow video was shared with by email. They
// watch it with no account, through the link in the email: `token` is its key.
// See the AddFlowVideoSharing migration.
const { EntitySchema } = require("typeorm");

const FlowVideoInvite = new EntitySchema({
  name: "FlowVideoInvite",
  tableName: "flow_video_invites",
  columns: {
    id: { type: "uuid", primary: true, generated: "uuid" },
    flowVideoId: { name: "flow_video_id", type: "uuid" },
    // Lower-cased.
    email: { type: "varchar", length: 254 },
    token: { type: "varchar", length: 64 },
    invitedById: { name: "invited_by_id", type: "uuid", nullable: true },
    createdAt: { name: "created_at", type: "timestamptz", createDate: true },
    lastSentAt: { name: "last_sent_at", type: "timestamptz", nullable: true },
    lastViewedAt: { name: "last_viewed_at", type: "timestamptz", nullable: true },
    viewCount: { name: "view_count", type: "int", default: 0 },
  },
  relations: {
    video: { type: "many-to-one", target: "FlowVideo", joinColumn: { name: "flow_video_id" }, onDelete: "CASCADE" },
  },
  indices: [
    { name: "uq_flow_video_invites_email", columns: ["flowVideoId", "email"], unique: true },
    { name: "uq_flow_video_invites_token", columns: ["token"], unique: true },
  ],
});

module.exports = { FlowVideoInvite };
