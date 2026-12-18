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
    // Whether it is shared outside the organisation, for the list to mark it. Only
    // there when the repository counted (the list does; a video just changed does not).
    ...(v.inviteCount !== undefined ? { shareAccess: v.shareAccess, inviteCount: v.inviteCount } : {}),
    ...(v.links ? { links: v.links.map(toFlowVideoLinkResponse) } : {}),
  };
}

// Who a video is shared with, for the Share dialog. `urlFor` turns a token into
// the address it opens: these are the keys, so they go only to whoever may share.
function toFlowVideoSharingResponse({ video, invites }, urlFor) {
  return {
    linkAccess: video.shareAccess,
    linkUrl: video.shareAccess === "anyone" && video.shareToken ? urlFor(video.shareToken) : null,
    invites: invites.map((i) => ({
      id: i.id,
      email: i.email,
      url: urlFor(i.token),
      invitedAt: i.createdAt,
      invitedBy: i.invitedByName,
      lastSentAt: i.lastSentAt,
      lastViewedAt: i.lastViewedAt,
      viewCount: i.viewCount,
    })),
  };
}

// What someone with a share link may see: the video to play and who shared it.
// Nothing that says where it lives (project, page, who else it is linked to).
function toPublicFlowVideoResponse({ video, sharedBy }) {
  return {
    title: video.title,
    description: video.description ?? null,
    durationSeconds: video.durationSeconds ?? null,
    fileUrl: video.fileUrl,
    mimeType: video.mimeType,
    sharedBy: sharedBy ?? null,
    createdAt: video.createdAt,
  };
}

module.exports = { toFlowVideoResponse, toFlowVideoLinkResponse, toFlowVideoSharingResponse, toPublicFlowVideoResponse };
