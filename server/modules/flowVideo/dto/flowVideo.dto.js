// modules/flowVideo/dto/flowVideo.dto.js
const { toTicketRefResponse } = require("../../ticketLink/dto/ticketLink.dto");
const { toPublicUserFlow } = require("../domain/userFlow");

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
    // Whether it has a transcript (the text itself is fetched when someone opens it).
    ...(v.hasTranscript !== undefined ? { hasTranscript: v.hasTranscript } : {}),
    // Whether the AI wrote a user flow from it (fetched when someone opens it).
    ...(v.hasUserFlow !== undefined ? { hasUserFlow: v.hasUserFlow } : {}),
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
function toPublicFlowVideoResponse({ video, sharedBy, transcript, userFlow }) {
  return {
    title: video.title,
    description: video.description ?? null,
    durationSeconds: video.durationSeconds ?? null,
    fileUrl: video.fileUrl,
    mimeType: video.mimeType,
    // What is said in it, if the person who shared it kept a transcript.
    transcript: transcript ?? null,
    // The user flow written from it, if the team made one: the steps, not the notes
    // for the team (see toPublicUserFlow).
    userFlow: toPublicUserFlow(userFlow),
    sharedBy: sharedBy ?? null,
    createdAt: video.createdAt,
  };
}

// GET /flow-videos/:id/transcript
function toFlowVideoTranscriptResponse(transcript) {
  return { transcript: transcript ?? null };
}

// GET and POST /flow-videos/:id/user-flow: the flow (null when none was written),
// with `stale` when the transcript changed after it was written. After a
// generation the AI's own details come with it, as for every AI feature.
function toFlowVideoUserFlowResponse(userFlow, meta = {}) {
  return { userFlow: userFlow ?? null, ...meta };
}

module.exports = {
  toFlowVideoUserFlowResponse,
  toFlowVideoResponse,
  toFlowVideoLinkResponse,
  toFlowVideoSharingResponse,
  toPublicFlowVideoResponse,
  toFlowVideoTranscriptResponse,
};
