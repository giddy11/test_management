// endpoints/bug.endpoints.ts
import { wrapCall, uploadCall, fetchBytes, BULK_TIMEOUT_MS } from "@/transport/http"
import type {
  Bug,
  BugAttachment,
  BugComment,
  BugSearchField,
  BugStatusHistoryEntry,
  CreateBugPayload,
  ManageBugPayload,
  MoveBugPayload,
} from "@/types/bug.types"

const obj = (p: unknown) => p as Record<string, unknown>

export const BugEndpoints = {
  fetchAll: (params: {
    projectId: string
    page?: number
    limit?: number
    status?: string
    severity?: string
    priority?: string
    assignedToId?: string
    search?: string
    searchBy?: BugSearchField
    // YYYY-MM-DD, inclusive — filters on the date the bug was reported.
    from?: string
    to?: string
    // Not yet Fixed/Verified/Closed — the tab-count "pending" figure.
    pending?: boolean
  }) => wrapCall<Bug[]>("GET", "/api/v1/bugs", obj(params)),
  fetchById: (id: string) => wrapCall<Bug>("GET", `/api/v1/bugs/${id}`),
  fetchByCode: (code: string) => wrapCall<Bug>("GET", `/api/v1/bugs/by-code/${code}`),
  create: (payload: CreateBugPayload) => wrapCall<Bug>("POST", "/api/v1/bugs", obj(payload)),
  manage: (id: string, payload: ManageBugPayload) =>
    wrapCall<Bug>("PATCH", `/api/v1/bugs/${id}`, obj(payload)),
  // Switch a bug to the project it should have been reported in.
  move: (id: string, payload: MoveBugPayload) =>
    wrapCall<Bug>("POST", `/api/v1/bugs/${id}/move`, obj(payload)),
  bulkAssign: (payload: { ids: string[]; assignedToId: string }) =>
    wrapCall<Bug[]>("POST", "/api/v1/bugs/bulk-assign", obj(payload), { timeoutMs: BULK_TIMEOUT_MS }),
  bulkDelete: (ids: string[]) =>
    wrapCall<null>("POST", "/api/v1/bugs/bulk-delete", obj({ ids }), { timeoutMs: BULK_TIMEOUT_MS }),
  history: (id: string) => wrapCall<BugStatusHistoryEntry[]>("GET", `/api/v1/bugs/${id}/history`),
  remove: (id: string) => wrapCall<null>("DELETE", `/api/v1/bugs/${id}`),
}

export const BugAttachmentEndpoints = {
  fetchAll: (bugId: string) => wrapCall<BugAttachment[]>("GET", `/api/v1/bugs/${bugId}/attachments`),
  upload: (bugId: string, files: File[]) =>
    uploadCall<BugAttachment[]>(`/api/v1/bugs/${bugId}/attachments`, files, "images"),
  remove: (bugId: string, attachmentId: string) =>
    wrapCall<null>("DELETE", `/api/v1/bugs/${bugId}/attachments/${attachmentId}`),
  // The file itself, read by the API (storage can block public links to zips and PDFs).
  filePath: (bugId: string, attachmentId: string) => `/api/v1/bugs/${bugId}/attachments/${attachmentId}/file`,
  bytes: (bugId: string, attachmentId: string) =>
    fetchBytes(`/api/v1/bugs/${bugId}/attachments/${attachmentId}/file`),
}

export const BugCommentEndpoints = {
  fetchAll: (bugId: string, params: { page?: number; limit?: number } = {}) =>
    wrapCall<BugComment[]>("GET", `/api/v1/bugs/${bugId}/comments`, obj(params)),
  create: (bugId: string, body: string, parentId?: string, mentionedUserIds?: string[]) =>
    wrapCall<BugComment>("POST", `/api/v1/bugs/${bugId}/comments`, obj({ body, parentId, mentionedUserIds })),
  edit: (bugId: string, commentId: string, body: string) =>
    wrapCall<BugComment>("PATCH", `/api/v1/bugs/${bugId}/comments/${commentId}`, { body }),
  remove: (bugId: string, commentId: string) =>
    wrapCall<null>("DELETE", `/api/v1/bugs/${bugId}/comments/${commentId}`),
  setReaction: (bugId: string, commentId: string, reaction: "like" | "dislike" | null) =>
    wrapCall<BugComment>("POST", `/api/v1/bugs/${bugId}/comments/${commentId}/reactions`, { reaction }),
}
