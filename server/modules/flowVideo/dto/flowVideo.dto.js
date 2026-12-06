// modules/flowVideo/dto/flowVideo.dto.js

function toFlowVideoResponse(v) {
  if (!v) return null;
  return {
    id: v.id,
    projectId: v.projectId,
    title: v.title,
    description: v.description ?? null,
    pageUrl: v.pageUrl ?? null,
    durationSeconds: v.durationSeconds ?? null,
    fileName: v.fileName,
    fileUrl: v.fileUrl,
    mimeType: v.mimeType,
    fileSizeBytes: v.fileSizeBytes,
    createdById: v.createdById ?? null,
    createdByName: v.createdByName ?? null,
    createdAt: v.createdAt,
  };
}

module.exports = { toFlowVideoResponse };
