// modules/flowVideo/entities/flowVideo.entity.js
// A screen recording of a flow, shared to a project from the browser extension.
// The file is in Cloudinary; see the migration AddFlowVideos.
const { EntitySchema } = require("typeorm");

const FlowVideo = new EntitySchema({
  name: "FlowVideo",
  tableName: "flow_videos",
  columns: {
    id: { type: "uuid", primary: true, generated: "uuid" },
    projectId: { name: "project_id", type: "uuid" },
    title: { type: "varchar", length: 200 },
    description: { type: "text", nullable: true },
    // The page the flow starts on.
    pageUrl: { name: "page_url", type: "varchar", length: 500, nullable: true },
    durationSeconds: { name: "duration_seconds", type: "int", nullable: true },
    fileName: { name: "file_name", type: "varchar", length: 255 },
    fileUrl: { name: "file_url", type: "text" },
    // Cloudinary public id: needed to delete the video later.
    filePublicId: { name: "file_public_id", type: "varchar", length: 255, nullable: true },
    mimeType: { name: "mime_type", type: "varchar", length: 100 },
    fileSizeBytes: { name: "file_size_bytes", type: "int" },
    createdById: { name: "created_by_id", type: "uuid", nullable: true },
    // What was said, one "[m:ss] text" line per stretch of speech (see the
    // AddFlowVideoTranscript migration). Not loaded with the video: the list would
    // carry every transcript of the project; read it with findTranscript.
    transcript: { type: "text", nullable: true, select: false },
    // The user flow the AI wrote from the transcript (AddFlowVideoUserFlow
    // migration). Read with findUserFlow, for the same reason as the transcript.
    userFlow: { name: "user_flow", type: "jsonb", nullable: true, select: false },
    // Sharing outside the organisation (see the AddFlowVideoSharing migration):
    // 'restricted' = only the people invited by email, 'anyone' = whoever has the
    // link. shareToken is that link's key, set only while shareAccess is 'anyone'.
    shareAccess: { name: "share_access", type: "varchar", length: 20, default: "restricted" },
    shareToken: { name: "share_token", type: "varchar", length: 64, nullable: true },
    createdAt: { name: "created_at", type: "timestamptz", createDate: true },
    updatedAt: { name: "updated_at", type: "timestamptz", updateDate: true },
  },
  relations: {
    project: { type: "many-to-one", target: "Project", joinColumn: { name: "project_id" }, onDelete: "CASCADE" },
  },
  indices: [{ name: "idx_flow_videos_project_created", columns: ["projectId", "createdAt"] }],
});

module.exports = { FlowVideo };
