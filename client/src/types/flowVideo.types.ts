// types/flowVideo.types.ts — mirrors server/modules/flowVideo (dto/flowVideo.dto.js).
import type { TicketRef, TicketType } from "@/types/ticketLink.types"

// A bug, feature request or ticket that a video shows.
export interface FlowVideoLink {
  linkId: string
  // The item on the other end: "BF-…", "FR-…" or "TKT-…", with its title and status.
  ticket: TicketRef
  linkedAt: string
  linkedById: string | null
  linkedBy: string | null
}

// A screen recording of someone doing a flow, shared to the project from the
// Chrome/Edge extension, so anyone on it can watch how something is done.
export interface FlowVideo {
  id: string
  projectId: string
  title: string
  description: string | null
  pageUrl: string | null
  durationSeconds: number | null
  fileName: string
  fileUrl: string
  mimeType: string
  fileSizeBytes: number
  createdById: string | null
  createdByName: string | null
  createdAt: string
  // What it is linked to. On the project's list; a video that was just changed
  // or moved comes back without, so read it as `links ?? []`.
  links?: FlowVideoLink[]
  // Whether it is shared outside the organisation: "anyone" = whoever has the
  // link, and how many people were invited by email. On the project's list only.
  shareAccess?: FlowVideoLinkAccess
  inviteCount?: number
  // Whether it has a transcript. The text itself is fetched when someone opens it
  // (useFlowVideoTranscript). On the project's list only, like `inviteCount`.
  hasTranscript?: boolean
  // Whether the AI wrote a user flow from the transcript (read with
  // useFlowVideoUserFlow). On the project's list only.
  hasUserFlow?: boolean
  // How many click screenshots it has (the extension takes one at every click while
  // recording; read with useFlowVideoShots). On the project's list only.
  shotCount?: number
}

// A screenshot taken at one click while the video was recorded: a step of the
// click-by-click guide beside it. `x`/`y` are where the pointer was, as a fraction of
// the picture (0..1), or null when unknown.
export interface FlowVideoShot {
  id: string
  // Milliseconds into the video where the click happened.
  atMs: number
  url: string
  width: number
  height: number
  x: number | null
  y: number | null
  // What was clicked, in words: Click “New project”. A person can reword it.
  label: string
  // The page it was taken on (address only, no query string).
  pageUrl: string | null
}

// As someone with a share link sees it: without the page address.
export type PublicFlowVideoShot = Omit<FlowVideoShot, "pageUrl">

// One step of a user flow.
export interface UserFlowStep {
  title: string
  // What to do, in plain words (the fields to fill in, what to choose). May be empty.
  detail: string
  // What should be on screen afterwards, when the presenter said so. May be empty.
  expected: string
  // Seconds into the video where the presenter begins it; null when unknown.
  at: number | null
}

// The user flow the AI wrote from a video's transcript: the cleaned-up, ordered
// version of what the presenter said. `toCheck` is where it had to guess.
export interface FlowVideoUserFlow {
  title: string
  summary: string
  before: string[]
  steps: UserFlowStep[]
  tips: string[]
  toCheck: string[]
  generatedAt: string
  model: string
  // True when the transcript was changed after the flow was written.
  stale: boolean
  // True when a person has edited it by hand since the AI wrote it.
  edited: boolean
  editedAt: string | null
}

// "Clean up with AI" on a transcript: the same words tidied (filler out, punctuation in),
// each line keeping its time. Nothing is saved by asking; the person keeps it by saving.
export interface CleanTranscriptPayload {
  projectId: string
  transcript: string
  title?: string
  description?: string
}

export interface CleanedTranscript {
  transcript: string
  // Where the AI corrected a word or couldn't tell what was meant: for the person to check.
  notes: string[]
  // Lines whose words were changed, lines taken out (only filler), lines left as said.
  changed: number
  dropped: number
  kept: number
}

// What a person saves when they edit a flow by hand: the whole flow, replaced.
export type UpdateUserFlowPayload = Pick<FlowVideoUserFlow, "title" | "summary" | "before" | "steps" | "tips" | "toCheck">

// The flow as someone with a share link reads it: the steps, not the team's notes.
export type PublicUserFlow = Pick<FlowVideoUserFlow, "title" | "summary" | "before" | "steps" | "tips" | "generatedAt" | "edited">

// The draft testing guide made from a flow.
export interface GuideFromUserFlow {
  id: string
  projectId: string
  title: string
  status: string
}

// GET /flow-videos/:id/user-flow, and POST (which adds who wrote it).
export interface FlowVideoUserFlowResult {
  userFlow: FlowVideoUserFlow | null
  provider?: string
  model?: string
  creditsCharged?: number
}

// Who can open a video through its link, with no account: only the people invited
// by email ("restricted"), or everyone who has the link ("anyone").
export type FlowVideoLinkAccess = "restricted" | "anyone"

// One person a video was shared with by email. `url` is their own link.
export interface FlowVideoInvite {
  id: string
  email: string
  url: string
  invitedAt: string
  invitedBy: string | null
  // When their email was last sent (null: it never went out) and when they last watched.
  lastSentAt: string | null
  lastViewedAt: string | null
  viewCount: number
}

// The Share dialog's state for one video. `linkUrl` is set while access is "anyone".
export interface FlowVideoSharing {
  linkAccess: FlowVideoLinkAccess
  linkUrl: string | null
  invites: FlowVideoInvite[]
}

export interface InviteToFlowVideoPayload {
  emails: string[]
  message?: string
}

// The sharing state, and for each address whether its email went out.
export interface InviteToFlowVideoResult extends FlowVideoSharing {
  results: { email: string; emailed: boolean }[]
}

// What a share link opens, for someone with no account (the public watch page).
// A video's transcript read aloud in one of the AI's voices: an audio track the video can be
// played with in place of its own sound. Enough of it to play.
export interface PlayableNarration {
  id: string
  voice: string
  audioUrl: string
  durationSeconds: number | null
}

export interface FlowVideoNarration extends Omit<PlayableNarration, "audioUrl"> {
  // "working" while it is being recorded. One recorded before keeps its track (audioUrl) meanwhile.
  status: "working" | "ready" | "failed"
  error: string | null
  // What to know about how it fits the video (lines that start late, say).
  note: string | null
  progress: { done: number; total: number }
  audioUrl: string | null
  // The transcript has changed since it was recorded.
  stale: boolean
  // The video as a file with this voice in it, when the storage can make one.
  narratedUrl: string | null
  createdAt: string
  updatedAt: string
}

export interface NarrationVoice {
  id: string
  tone: string
}

export interface PublicFlowVideo {
  title: string
  description: string | null
  durationSeconds: number | null
  fileUrl: string
  mimeType: string
  // What is said in it, when the person who shared it kept a transcript.
  transcript: string | null
  // The user flow written from it, when the team made one.
  userFlow: PublicUserFlow | null
  // The click screenshots, in the order they happened (empty when it has none).
  shots: PublicFlowVideoShot[]
  // The AI voices it can be heard in (absent from a server that doesn't have them yet).
  narrations?: PlayableNarration[]
  sharedBy: string | null
  createdAt: string
}

export interface AddFlowVideoLinkPayload {
  itemType: TicketType
  itemId: string
}

export interface CreateFlowVideoPayload {
  projectId: string
  title: string
  description?: string
  durationSeconds?: number
  // What was said, one "[m:ss] text" line per stretch of speech (see lib/transcript.ts).
  transcript?: string
  file: File
}

export interface MoveFlowVideoPayload {
  projectId: string
}

export interface UpdateFlowVideoPayload {
  title?: string
  description?: string | null
  // null (or empty) takes the transcript off.
  transcript?: string | null
}

// GET /flow-videos/:id/transcript
export interface FlowVideoTranscript {
  transcript: string | null
}
