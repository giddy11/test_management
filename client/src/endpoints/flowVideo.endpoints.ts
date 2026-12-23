// endpoints/flowVideo.endpoints.ts — flow videos (/api/v1/flow-videos).
// They're recorded in the web app (or the browser extension) or uploaded as a
// file; the web app lists, plays, renames and deletes them.
import { BULK_TIMEOUT_MS, uploadWithFields, wrapCall } from "@/transport/http"
import type {
  AddFlowVideoLinkPayload,
  CleanedTranscript,
  CleanTranscriptPayload,
  CreateFlowVideoPayload,
  FlowVideo,
  FlowVideoLink,
  FlowVideoLinkAccess,
  FlowVideoNarration,
  FlowVideoShot,
  FlowVideoSharing,
  FlowVideoTranscript,
  FlowVideoUserFlowResult,
  GuideFromUserFlow,
  InviteToFlowVideoPayload,
  InviteToFlowVideoResult,
  MoveFlowVideoPayload,
  NarrationVoice,
  PublicFlowVideo,
  UpdateFlowVideoPayload,
  UpdateUserFlowPayload,
} from "@/types/flowVideo.types"
import type { TicketType } from "@/types/ticketLink.types"

export const FlowVideoEndpoints = {
  fetchAll: (projectId: string) => wrapCall<FlowVideo[]>("GET", "/api/v1/flow-videos", { projectId }),
  // The videos linked to one bug, feature request or ticket.
  fetchLinkedTo: (type: TicketType, id: string) => wrapCall<FlowVideo[]>("GET", "/api/v1/flow-videos/linked", { type, id }),
  // Say a video shows a bug, feature request or ticket of its project, and take that back.
  addLink: (id: string, payload: AddFlowVideoLinkPayload) =>
    wrapCall<FlowVideoLink>("POST", `/api/v1/flow-videos/${id}/links`, payload as unknown as Record<string, unknown>),
  removeLink: (id: string, linkId: string) => wrapCall<null>("DELETE", `/api/v1/flow-videos/${id}/links/${linkId}`),
  // What the video says, as text (the list only says whether there is a transcript).
  transcript: (id: string) => wrapCall<FlowVideoTranscript>("GET", `/api/v1/flow-videos/${id}/transcript`),
  // The user flow the AI wrote from the transcript; writing one is an AI request, so allow for it.
  userFlow: (id: string) => wrapCall<FlowVideoUserFlowResult>("GET", `/api/v1/flow-videos/${id}/user-flow`),
  generateUserFlow: (id: string) =>
    wrapCall<FlowVideoUserFlowResult>("POST", `/api/v1/flow-videos/${id}/user-flow`, undefined, { timeoutMs: 3 * 60_000 }),
  // "Clean up with AI" on a transcript, saved or not: the tidied text comes back and nothing is stored.
  cleanTranscript: (payload: CleanTranscriptPayload) =>
    wrapCall<CleanedTranscript>("POST", "/api/v1/flow-videos/clean-transcript", payload as unknown as Record<string, unknown>, { timeoutMs: 3 * 60_000 }),
  // AI voices: the transcript read aloud. Recording one is answered at once and carries on; the list shows how far it is.
  narrationVoices: () => wrapCall<{ voices: NarrationVoice[] }>("GET", "/api/v1/flow-videos/narration-voices"),
  narrations: (id: string) => wrapCall<FlowVideoNarration[]>("GET", `/api/v1/flow-videos/${id}/narrations`),
  recordNarration: (id: string, voice: string) => wrapCall<FlowVideoNarration>("POST", `/api/v1/flow-videos/${id}/narrations`, { voice }),
  removeNarration: (id: string, narrationId: string) => wrapCall<null>("DELETE", `/api/v1/flow-videos/${id}/narrations/${narrationId}`),
  removeUserFlow: (id: string) => wrapCall<null>("DELETE", `/api/v1/flow-videos/${id}/user-flow`),
  updateUserFlow: (id: string, payload: UpdateUserFlowPayload) =>
    wrapCall<FlowVideoUserFlowResult>("PUT", `/api/v1/flow-videos/${id}/user-flow`, payload as unknown as Record<string, unknown>),
  // The screenshots taken at each click while it was recorded (the extension adds them;
  // here they can be read, reworded and deleted).
  shots: (id: string) => wrapCall<FlowVideoShot[]>("GET", `/api/v1/flow-videos/${id}/shots`),
  updateShot: (id: string, shotId: string, label: string) =>
    wrapCall<FlowVideoShot>("PATCH", `/api/v1/flow-videos/${id}/shots/${shotId}`, { label }),
  removeShot: (id: string, shotId: string) => wrapCall<null>("DELETE", `/api/v1/flow-videos/${id}/shots/${shotId}`),
  // The flow as a draft testing guide in the video's project.
  createGuideFromUserFlow: (id: string) => wrapCall<GuideFromUserFlow>("POST", `/api/v1/flow-videos/${id}/testing-guide`),
  create: ({ file, durationSeconds, description, transcript, ...fields }: CreateFlowVideoPayload, onProgress?: (fraction: number) => void) =>
    uploadWithFields<FlowVideo>(
      "/api/v1/flow-videos",
      file,
      {
        ...fields,
        ...(description ? { description } : {}),
        ...(transcript ? { transcript } : {}),
        ...(durationSeconds ? { durationSeconds: String(Math.round(durationSeconds)) } : {}),
      },
      "video",
      // Up to 100 MB on a slow connection.
      { timeoutMs: 15 * 60_000, onProgress }
    ),
  update: (id: string, payload: UpdateFlowVideoPayload) =>
    wrapCall<FlowVideo>("PATCH", `/api/v1/flow-videos/${id}`, payload as Record<string, unknown>),
  // Switch a video to the project it should have been shared to.
  move: (id: string, payload: MoveFlowVideoPayload) =>
    wrapCall<FlowVideo>("POST", `/api/v1/flow-videos/${id}/move`, payload as unknown as Record<string, unknown>),
  remove: (id: string) => wrapCall<null>("DELETE", `/api/v1/flow-videos/${id}`),
  // Several of a project's videos at once; the ones the caller may not delete are skipped.
  removeMany: (projectId: string, ids: string[]) =>
    wrapCall<{ deleted: number; skipped: number }>("POST", "/api/v1/flow-videos/bulk-delete", { projectId, ids }, { timeoutMs: BULK_TIMEOUT_MS }),

  // ── Sharing with people outside the organisation (no account to watch) ──────
  sharing: (id: string) => wrapCall<FlowVideoSharing>("GET", `/api/v1/flow-videos/${id}/sharing`),
  // Who can open the video through its link: only the invited, or anyone who has it.
  setLinkAccess: (id: string, access: FlowVideoLinkAccess) =>
    wrapCall<FlowVideoSharing>("PUT", `/api/v1/flow-videos/${id}/sharing/link`, { access }),
  // Emails each person a link of their own. Up to 20 at a time, each one an email sent: allow for it.
  invite: (id: string, payload: InviteToFlowVideoPayload) =>
    wrapCall<InviteToFlowVideoResult>("POST", `/api/v1/flow-videos/${id}/sharing/invites`, payload as unknown as Record<string, unknown>, {
      timeoutMs: BULK_TIMEOUT_MS,
    }),
  resendInvite: (id: string, inviteId: string) =>
    wrapCall<{ emailed: boolean }>("POST", `/api/v1/flow-videos/${id}/sharing/invites/${inviteId}/resend`),
  removeInvite: (id: string, inviteId: string) => wrapCall<FlowVideoSharing>("DELETE", `/api/v1/flow-videos/${id}/sharing/invites/${inviteId}`),
}

// What a share link opens: no sign-in, the link's own token is the key.
export const PublicFlowVideoEndpoints = {
  fetch: (token: string) => wrapCall<PublicFlowVideo>("GET", `/api/v1/public/flow-videos/${encodeURIComponent(token)}`),
}
