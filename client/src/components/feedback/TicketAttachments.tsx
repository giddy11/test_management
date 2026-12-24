// components/feedback/TicketAttachments.tsx — the files a ticket was raised with
// (a message's files are in TicketCommentThread). Pictures show as thumbnails,
// documents by name; PDFs open through the API (see FileLink).
import { FileText } from "lucide-react"
import { FileLink } from "@/components/shared/FileLink"
import { FeedbackEndpoints } from "@/endpoints/feedback.endpoints"
import type { Feedback } from "@/types/feedback.types"

export function TicketAttachments({ feedback }: { feedback: Pick<Feedback, "id" | "attachments"> }) {
  if (feedback.attachments.length === 0) return null
  return (
    <div className="flex flex-wrap gap-2">
      {feedback.attachments.map((a) =>
        // No recorded type means a public-form screenshot.
        !a.mimeType || a.mimeType.startsWith("image/") ? (
          <a key={a.id} href={a.url} target="_blank" rel="noreferrer" title={a.fileName ?? undefined}>
            <img
              src={a.url}
              alt={a.fileName ?? "Attachment"}
              className="size-20 rounded-md border object-cover transition-opacity hover:opacity-80"
            />
          </a>
        ) : (
          <FileLink
            key={a.id}
            fileName={a.fileName ?? "Attachment"}
            href={a.url}
            apiPath={FeedbackEndpoints.ticketFilePath(feedback.id, a.id)}
            title={a.fileName ?? undefined}
            className="flex items-center gap-2 self-start rounded-md border bg-background px-2.5 py-1.5 text-xs hover:bg-accent"
          >
            <FileText className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="max-w-48 truncate">{a.fileName ?? "Attachment"}</span>
          </FileLink>
        )
      )}
    </div>
  )
}
