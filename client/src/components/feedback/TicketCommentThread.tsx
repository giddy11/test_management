// A ticket's back-and-forth comment thread — the internal (staff) side.
// Reads are a realtime Firestore listener (same collection the public
// submitter side reads too — see TicketThreadDialog.tsx); writes stay REST
// so the server can enforce staff/tier access rules and the submitter's
// email+code credential before anything is ever written.
import { lazy, Suspense, useEffect, useRef, useState } from "react"
import { FileText, Network, Paperclip, PlayCircle, Reply, Send, X } from "lucide-react"
import { toast } from "sonner"
import { ATTACHMENT_ACCEPT } from "@/lib/attachments"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { InlineLoader } from "@/components/shared/PageLoader"
import { CollapsibleReplies } from "@/components/shared/CollapsibleReplies"
import { FileLink } from "@/components/shared/FileLink"
import { FeedbackEndpoints } from "@/endpoints/feedback.endpoints"
import { MentionTextarea } from "@/components/shared/MentionTextarea"
import { MentionText } from "@/components/shared/MentionText"
import { useAddFeedbackComment, useAddSupportComment } from "@/hooks/useFeedback"
import { useFeedbackCommentThread } from "@/hooks/useFeedbackComments"
import { useUsers } from "@/hooks/useUsers"
import { useProject } from "@/hooks/useProjects"
import { useAuth } from "@/contexts/AuthContext"
import { ApiError } from "@/transport/http"
import { groupIntoThreads } from "@/lib/commentThreads"
import { isBrowserLogFile } from "@/lib/browserLog"
import type { FeedbackComment, FeedbackCommentAttachment } from "@/types/feedback.types"

const SessionReplayDialog = lazy(() => import("@/components/bugs/SessionReplayDialog"))
const BrowserLogDialog = lazy(() => import("@/components/browserLog/BrowserLogDialog"))

const MAX_ATTACHMENTS = 5
const MAX_FILE_MB = 25
// Screenshots, screen recordings, documents, logs and zips.
const ACCEPT = `${ATTACHMENT_ACCEPT},video/webm,video/mp4,video/quicktime,.webm,.mp4,.mov`
const isReplayZip = (name: string | null) => /^session-replay.*\.zip$/i.test(name ?? "")
const isVideoAttachment = (a: FeedbackCommentAttachment) =>
  Boolean(a.mimeType?.startsWith("video/") || /\.(webm|mp4|mov)$/i.test(a.name ?? ""))

const initials = (name: string) =>
  name.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase() || "?"

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

// `apiPath`: where the API serves this file, for PDFs and zips (the storage can
// block public links to those).
function AttachmentChip({
  attachment,
  apiPath,
  onWatchReplay,
  onInspectLog,
}: {
  attachment: FeedbackCommentAttachment
  apiPath: string
  onWatchReplay: () => void
  onInspectLog: () => void
}) {
  if (attachment.mimeType?.startsWith("image/")) {
    return (
      <a href={attachment.url} target="_blank" rel="noreferrer">
        <img
          src={attachment.url}
          alt={attachment.name ?? "Attachment"}
          className="size-20 rounded-md border object-cover transition-opacity hover:opacity-80"
        />
      </a>
    )
  }
  if (isVideoAttachment(attachment)) {
    return (
      <video
        src={attachment.url}
        controls
        preload="metadata"
        className="max-h-48 w-full max-w-xs rounded-md border bg-black"
      />
    )
  }
  if (isReplayZip(attachment.name)) {
    return (
      <button
        type="button"
        onClick={onWatchReplay}
        className="flex items-center gap-2 rounded-md border border-primary/30 bg-primary/10 px-2.5 py-1.5 text-xs font-medium text-primary hover:bg-primary/20"
      >
        <PlayCircle className="size-4 shrink-0" />
        <span>Watch session replay</span>
        {attachment.bytes != null && <span className="font-normal text-muted-foreground">{formatBytes(attachment.bytes)}</span>}
      </button>
    )
  }
  if (isBrowserLogFile(attachment.name)) {
    return (
      <button
        type="button"
        onClick={onInspectLog}
        className="flex items-center gap-2 rounded-md border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 text-xs font-medium text-sky-700 hover:bg-sky-500/20 dark:text-sky-400"
        data-cy="inspect-browser-log"
      >
        <Network className="size-4 shrink-0" />
        <span>Inspect browser log</span>
        {attachment.bytes != null && <span className="font-normal text-muted-foreground">{formatBytes(attachment.bytes)}</span>}
      </button>
    )
  }
  return (
    <FileLink
      fileName={attachment.name ?? ""}
      href={attachment.url}
      apiPath={apiPath}
      className="flex items-center gap-2 rounded-md border bg-background px-2.5 py-1.5 text-xs hover:bg-accent"
    >
      <FileText className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="max-w-[10rem] truncate">{attachment.name ?? "Attachment"}</span>
      {attachment.bytes != null && <span className="text-muted-foreground">{formatBytes(attachment.bytes)}</span>}
    </FileLink>
  )
}

// Once a ticket is escalated, both the product team and the escalating
// company's IT support post here as "staff" — badge which side, so a
// three-way thread (submitter / IT support / product team) reads clearly.
function staffLabel(authorRole: string | null): string {
  if (authorRole === "it_support") return "IT Support"
  if (authorRole === "admin" || authorRole === "superadmin" || authorRole === "user") return "Product team"
  return "Staff"
}

function CommentRow({
  feedbackId,
  support,
  comment,
  isMine,
  onReply,
  onWatchReplay,
  onInspectLog,
}: {
  feedbackId: string
  support: boolean
  comment: FeedbackComment
  isMine: boolean
  onReply: () => void
  onWatchReplay: (apiPath: string, title: string) => void
  onInspectLog: (apiPath: string, title: string) => void
}) {
  return (
    <div className="flex items-start gap-3">
      <Avatar className="size-8 shrink-0">
        <AvatarFallback className="text-xs">{initials(comment.authorName)}</AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1 rounded-lg border bg-muted/30 p-3">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">{comment.authorName}</span>
          <Badge variant={comment.authorType === "submitter" ? "outline" : "secondary"} className="text-[10px]">
            {isMine
              ? "You"
              : comment.authorType === "submitter"
              ? "Submitter"
              : staffLabel(comment.authorRole)}
          </Badge>
          <span className="ml-auto text-xs text-muted-foreground">
            {new Date(comment.createdAt).toLocaleString()}
          </span>
        </div>
        <p className="mt-1 whitespace-pre-wrap break-words text-sm text-muted-foreground">
          <MentionText body={comment.body} mentions={comment.mentions} />
        </p>
        {comment.attachments.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-2">
            {comment.attachments.map((a, i) => {
              const apiPath = FeedbackEndpoints.commentFilePath(feedbackId, comment.id, i, support)
              return (
                <AttachmentChip
                  key={`${a.url}-${i}`}
                  attachment={a}
                  apiPath={apiPath}
                  onWatchReplay={() => onWatchReplay(apiPath, a.name ?? "Session replay")}
                  onInspectLog={() => onInspectLog(apiPath, a.name ?? "browser-log.txt")}
                />
              )
            })}
          </div>
        )}
        <Button variant="ghost" size="sm" className="mt-1 h-6 px-1.5 text-xs text-muted-foreground" onClick={onReply}>
          <Reply className="mr-1 size-3" /> Reply
        </Button>
      </div>
    </div>
  )
}

// projectId and ticket: for "Explain this failure" in an attached browser log
// or replay (the AI request is made in the ticket's project).
export function TicketCommentThread({
  feedbackId,
  support = false,
  projectId,
  ticket,
}: {
  feedbackId: string
  support?: boolean
  projectId?: string
  ticket?: { title?: string; description?: string }
}) {
  const { user } = useAuth()

  const { data: comments, isLoading, isError } = useFeedbackCommentThread(feedbackId)
  // The project's repositories, for opening a log's stack frames in VS Code.
  // Not asked for in the support view, whose readers may not see the project.
  const repositories = useProject(support ? "" : (projectId ?? "")).data?.repositories ?? []

  // Both write hooks are always called (rules of hooks) — only the relevant
  // one is ever invoked, picked below by `support`.
  const addProductComment = useAddFeedbackComment(feedbackId)
  const addSupportComment = useAddSupportComment(feedbackId)
  const addComment = support ? addSupportComment : addProductComment

  // Staff-to-staff mentions only — the org-wide user list, same as the
  // Bug/Feature Request composers; the server is the real gate, checking that
  // whoever's picked can actually see this specific ticket as staff.
  // Mentioning yourself is a no-op (server drops it) — leave yourself out of
  // the picker entirely rather than let it look like it silently failed.
  const { data: usersData } = useUsers({ limit: 100 })
  const mentionableUsers = (usersData?.data ?? [])
    .filter((u) => u.id !== user?.id)
    .map((u) => ({ id: u.id, name: u.name }))

  const [body, setBody] = useState("")
  const [files, setFiles] = useState<File[]>([])
  const [replyTo, setReplyTo] = useState<FeedbackComment | null>(null)
  const [mentionedIds, setMentionedIds] = useState<string[]>([])
  const [watchingReplay, setWatchingReplay] = useState<{ apiPath: string; title: string } | null>(null)
  const [inspectingLog, setInspectingLog] = useState<{ apiPath: string; title: string } | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  // Replying to a message further up a long thread shouldn't leave the user
  // hunting for the composer at the bottom — bring it to them instead.
  useEffect(() => {
    if (replyTo) {
      textareaRef.current?.scrollIntoView({ behavior: "smooth", block: "center" })
      textareaRef.current?.focus()
    }
  }, [replyTo])

  const addFiles = (list: FileList | null) => {
    if (!list) return
    const next = Array.from(list)
    const tooBig = next.find((f) => f.size > MAX_FILE_MB * 1024 * 1024)
    if (tooBig) {
      toast.error(`"${tooBig.name}" is over ${MAX_FILE_MB}MB`)
      return
    }
    setFiles((prev) => {
      const combined = [...prev, ...next]
      if (combined.length > MAX_ATTACHMENTS) {
        toast.error(`Up to ${MAX_ATTACHMENTS} attachments per message`)
        return combined.slice(0, MAX_ATTACHMENTS)
      }
      return combined
    })
  }

  const submit = () => {
    if (!body.trim() && files.length === 0) return
    addComment.mutate(
      { body: body.trim() || "Attached files.", files, parentId: replyTo?.id, mentionedUserIds: mentionedIds },
      {
        onError: (e) => toast.error(e instanceof ApiError ? e.message : "Failed to post message"),
        onSuccess: () => {
          setBody("")
          setFiles([])
          setReplyTo(null)
          setMentionedIds([])
        },
      }
    )
  }

  const threads = groupIntoThreads(comments)

  return (
    <div className="space-y-4">
      <h3 className="text-sm font-medium">Conversation ({comments.length})</h3>

      {isLoading && <InlineLoader className="py-6" />}

      {isError && (
        <p className="text-sm text-destructive">Couldn't load the conversation — try again shortly.</p>
      )}

      {!isLoading && !isError && comments.length === 0 && (
        <p className="text-sm text-muted-foreground">
          No messages yet — ask the submitter here if you need more information or a document.
        </p>
      )}

      <div className="space-y-3">
        {threads.map(({ root, replies }) => (
          <div key={root.id} className="space-y-3">
            <CommentRow
              feedbackId={feedbackId}
              support={support}
              comment={root}
              isMine={root.authorType === "staff" && root.authorId === user?.id}
              onReply={() => setReplyTo(root)}
              onWatchReplay={(apiPath, title) => setWatchingReplay({ apiPath, title })}
              onInspectLog={(apiPath, title) => setInspectingLog({ apiPath, title })}
            />
            <CollapsibleReplies
              replies={replies}
              renderReply={(r) => (
                <CommentRow
                  key={r.id}
                  feedbackId={feedbackId}
                  support={support}
                  comment={r}
                  isMine={r.authorType === "staff" && r.authorId === user?.id}
                  onReply={() => setReplyTo(r)}
                  onWatchReplay={(apiPath, title) => setWatchingReplay({ apiPath, title })}
                  onInspectLog={(apiPath, title) => setInspectingLog({ apiPath, title })}
                />
              )}
            />
          </div>
        ))}
      </div>

      <div className="space-y-2">
        {replyTo && (
          <div className="flex items-center justify-between rounded-md border bg-muted/30 px-3 py-1.5 text-xs text-muted-foreground">
            <span className="truncate">Replying to {replyTo.authorName}: "{replyTo.body.slice(0, 60)}"</span>
            <button type="button" aria-label="Cancel reply" onClick={() => setReplyTo(null)}>
              <X className="size-3.5" />
            </button>
          </div>
        )}
        <MentionTextarea
          textareaRef={textareaRef}
          rows={3}
          placeholder="Ask for more information, or let the submitter know what's needed… use @ to mention a teammate"
          value={body}
          onValueChange={setBody}
          onMention={(u) => setMentionedIds((prev) => (prev.includes(u.id) ? prev : [...prev, u.id]))}
          users={mentionableUsers}
        />
        {files.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {files.map((f, i) => (
              <span
                key={`${f.name}-${i}`}
                className="flex items-center gap-1.5 rounded-md border bg-muted/30 px-2 py-1 text-xs"
              >
                {f.name}
                <button
                  type="button"
                  aria-label={`Remove ${f.name}`}
                  onClick={() => setFiles((prev) => prev.filter((_, j) => j !== i))}
                >
                  <X className="size-3" />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="flex items-center justify-between gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept={ACCEPT}
            multiple
            className="hidden"
            onChange={(e) => {
              addFiles(e.target.files)
              e.target.value = ""
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
            disabled={files.length >= MAX_ATTACHMENTS}
          >
            <Paperclip className="mr-1.5 size-3.5" />
            Attach
          </Button>
          <Button size="sm" onClick={submit} disabled={addComment.isPending || (!body.trim() && files.length === 0)}>
            <Send className="mr-1.5 size-3.5" />
            {addComment.isPending ? "Sending…" : "Send"}
          </Button>
        </div>
      </div>

      {inspectingLog && (
        <Suspense fallback={null}>
          <BrowserLogDialog
            source={{ apiPath: inspectingLog.apiPath }}
            origin={{ projectId, ticket, repositories }}
            title={inspectingLog.title}
            onOpenChange={(o) => !o && setInspectingLog(null)}
          />
        </Suspense>
      )}
      {watchingReplay && (
        <Suspense fallback={null}>
          <SessionReplayDialog
            replay={{ apiPath: watchingReplay.apiPath }}
            origin={{ projectId, ticket, repositories }}
            title={watchingReplay.title}
            onOpenChange={(o) => !o && setWatchingReplay(null)}
          />
        </Suspense>
      )}
    </div>
  )
}
