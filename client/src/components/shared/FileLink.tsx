// components/shared/FileLink.tsx — the link around an attachment. Most files open
// from their storage link in a new tab. PDFs and zips are opened through the API
// instead (lib/openAttachment), because the storage account can block public
// links to those (the browser gets a 401): then it is a button, and `apiPath`
// is where the API serves the file.
import type { ReactNode } from "react"
import { needsApiDownload } from "@/lib/attachments"
import { openAttachment } from "@/lib/openAttachment"
import { cn } from "@/lib/utils"

interface Props {
  fileName: string
  /** The file's storage link. */
  href: string
  /** Where the API serves the file, for the types the storage may block. */
  apiPath: string
  className?: string
  title?: string
  children: ReactNode
}

export function FileLink({ fileName, href, apiPath, className, title, children }: Props) {
  if (needsApiDownload(fileName)) {
    return (
      <button
        type="button"
        onClick={() => openAttachment(apiPath, fileName)}
        className={cn("text-left", className)}
        title={title}
        data-cy="open-attachment"
      >
        {children}
      </button>
    )
  }
  return (
    <a href={href} target="_blank" rel="noreferrer" className={className} title={title}>
      {children}
    </a>
  )
}
