// modules/flowVideo/dto/flowVideo.dto.js
const { toTicketRefResponse } = require("../../ticketLink/dto/ticketLink.dto");

// One link, as the video shows it: the bug, feature request or ticket on the
// other end, and who linked it (the web app lets them, or a team lead, take it off).
function toFlowVideoLinkResponse(l) {
  return {
    linkId: l.id,
    ticket: toTicketRefResponse(l.ref),
    linkedAt: l.createdAt,
    linkedById: l.createdById ?? null,
    linkedBy: l.createdByName ?? null,
  };
}

// `links` is there when the service attached them (the project's list does);
// a video that was just changed or moved is returned without.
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
    ...(v.links ? { links: v.links.map(toFlowVideoLinkResponse) } : {}),
  };
}

module.exports = { toFlowVideoResponse, toFlowVideoLinkResponse };
