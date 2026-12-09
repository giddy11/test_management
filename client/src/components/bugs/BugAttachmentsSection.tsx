import { lazy, Suspense, useRef, useState } from "react"
import { Upload, Trash2, Paperclip, FileText, PlayCircle, Network } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/shared/ConfirmDialog"
import { InlineLoader } from "@/components/shared/PageLoader"
import {
  useBugAttachments,
  useUploadBugAttachments,
  useDeleteBugAttachment,
} from "@/hooks/useBugAttachments"
import { ApiError } from "@/transport/http"
import { BugAttachmentEndpoints } from "@/endpoints/bug.endpoints"
import { ATTACHMENT_ACCEPT, ATTACHMENT_HINT, fileBadge, isImageAttachment, isVideoAttachment, needsApiDownload } from "@/lib/attachments"
import { openAttachment } from "@/lib/openAttachment"
import { isBrowserLogFile } from "@/lib/browserLog"
import { useProject } from "@/hooks/useProjects"
import type { BugAttachment } from "@/types/bug.types"

// Only fetched when someone opens a replay (rrweb-player is large).
const SessionReplayDialog = lazy(() => import("./SessionReplayDialog"))
const BrowserLogDialog = lazy(() => import("@/components/browserLog/BrowserLogDialog"))

// A session replay the ServiceDesk4u Chrome extension attached.
const isReplay = (a: BugAttachment) => /^session-replay.*.zip$/i.test(a.fileName)

function prettySize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

// projectId, title and description: for "Explain this failure" in a browser log
// or replay (the AI request is made in the bug's project).
export function BugAttachmentsSection({
  bugId,
  projectId,
  title,
  description,
}: {
  bugId: string
  projectId?: string
  title?: string
  description?: string
}) {
  const project = useProject(projectId ?? "")
  const origin = { projectId, bugId, ticket: { title, description }, repositories: project.data?.repositories ?? [] }
  const inputRef = useRef<HTMLInputElement>(null)
  const { data: items = [], isLoading } = useBugAttachments(bugId)
  const upload = useUploadBugAttachments(bugId)
  const del = useDeleteBugAttachment(bugId)
  const [deleting, setDeleting] = useState<BugAttachment | null>(null)
  const [watching, setWatching] = useState<BugAttachment | null>(null)
  const [inspecting, setInspecting] = useState<BugAttachment | null>(null)

  const onPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    if (files.length === 0) return
    upload.mutate(files, {
      onError: (err) => toast.error(err instanceof ApiError ? err.message : "Upload failed"),
      onSuccess: () => toast.success("Uploaded"),
    })
    if (inputRef.current) inputRef.current.value = ""
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium">Attachments ({items.length})</h3>
        <input
          ref={inputRef}
          type="file"
          accept={ATTACHMENT_ACCEPT}
          multiple
          hidden
          onChange={onPick}
        />
        <Button size="sm" variant="outline" disabled={upload.isPending} onClick={() => inputRef.current?.click()} title={ATTACHMENT_HINT}>
          <Upload className="mr-1 size-4" /> {upload.isPending ? "Uploading…" : "Attach files"}
        </Button>
      </div>

      {isLoading && <InlineLoader className="py-6" />}
      {!isLoading && items.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed py-6 text-center">
          <Paperclip className="size-6 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">Nothing attached yet.</p>
          <p className="text-xs text-muted-foreground">{ATTACHMENT_HINT}</p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {items.map((a) => (
          <div key={a.id} className="group relative overflow-hidden rounded-lg border">
            {isReplay(a) ? (
              <button
                type="button"
                onClick={() => setWatching(a)}
                className="flex aspect-video w-full flex-col items-center justify-center gap-1 bg-gradient-to-br from-primary/15 via-primary/5 to-transparent text-primary transition-colors hover:from-primary/25"
                data-cy="watch-replay"
              >
                <PlayCircle className="size-9" />
                <span className="text-xs font-semibold">Watch replay</span>
              </button>
            ) : isBrowserLogFile(a.fileName) ? (
              <button
                type="button"
                onClick={() => setInspecting(a)}
                className="flex aspect-video w-full flex-col items-center justify-center gap-1 bg-gradient-to-br from-sky-500/15 via-sky-500/5 to-transparent text-sky-700 transition-colors hover:from-sky-500/25 dark:text-sky-400"
                data-cy="inspect-browser-log"
              >
                <Network className="size-8" />
                <span className="text-xs font-semibold">Inspect requests</span>
              </button>
            ) : isVideoAttachment(a) ? (
              <video
                controls
                preload="metadata"
                src={a.fileUrl}
                className="aspect-video w-full bg-black"
                data-cy="attachment-video"
              />
            ) : needsApiDownload(a.fileName) ? (
              // The storage can block public links to PDFs and zips: open it through the API.
              <button
                type="button"
                className="block w-full"
                onClick={() => openAttachment(BugAttachmentEndpoints.filePath(bugId, a.id), a.fileName)}
                data-cy="open-attachment"
              >
                <div className="flex aspect-video w-full flex-col items-center justify-center gap-1 bg-muted/50 text-muted-foreground">
                  <FileText className="size-7" />
                  <span className="text-[11px] font-semibold tracking-wide">{fileBadge(a.fileName)}</span>
                </div>
              </button>
            ) : (
            <a href={a.fileUrl} target="_blank" rel="noreferrer">
              {isImageAttachment(a) ? (
                <img src={a.fileUrl} alt={a.fileName} className="aspect-video w-full object-cover" />
              ) : (
                <div className="flex aspect-video w-full flex-col items-center justify-center gap-1 bg-muted/50 text-muted-foreground">
                  <FileText className="size-7" />
                  <span className="text-[11px] font-semibold tracking-wide">{fileBadge(a.fileName)}</span>
                </div>
              )}
            </a>
            )}
            <div className="flex items-center justify-between gap-1 px-2 py-1.5">
              <span className="truncate text-xs text-muted-foreground" title={a.fileName}>{a.fileName}</span>
              <span className="shrink-0 text-[10px] text-muted-foreground">{prettySize(a.fileSizeBytes)}</span>
            </div>
            <Button
              variant="secondary"
              size="icon"
              className="absolute right-1 top-1 size-7 opacity-0 transition-opacity group-hover:opacity-100"
              aria-label={`Delete ${a.fileName}`}
              onClick={() => setDeleting(a)}
            >
              <Trash2 className="size-3.5 text-destructive" />
            </Button>
          </div>
        ))}
      </div>

      {watching && (
        <Suspense fallback={null}>
          <SessionReplayDialog
            replay={{ bugId, attachmentId: watching.id }}
            origin={origin}
            title={watching.fileName}
            onOpenChange={(o) => !o && setWatching(null)}
          />
        </Suspense>
      )}

      {inspecting && (
        <Suspense fallback={null}>
          <BrowserLogDialog
            source={{ apiPath: BugAttachmentEndpoints.filePath(bugId, inspecting.id) }}
            origin={origin}
            title={inspecting.fileName}
            onOpenChange={(o) => !o && setInspecting(null)}
          />
        </Suspense>
      )}

      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete attachment"
        description={`"${deleting?.fileName ?? "This file"}" will be removed.`}
        confirmLabel="Delete"
        loading={del.isPending}
        onConfirm={() =>
          deleting &&
          del.mutate(deleting.id, {
            onError: (e) => toast.error(e instanceof Error ? e.message : "Failed"),
            onSuccess: () => { toast.success("Attachment deleted"); setDeleting(null) },
          })
        }
      />
    </div>
  )
}
