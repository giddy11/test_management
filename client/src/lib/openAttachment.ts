// lib/openAttachment.ts — opens an attachment through the API instead of its
// storage link. The storage account can block public links to PDFs and zips (the
// browser gets a 401), so those are fetched from the API, signed in, and handed
// to the browser as a file: a PDF opens in a new tab, a zip is saved.
import { toast } from "sonner"
import { fetchBytes } from "@/transport/http"

export async function openAttachment(path: string, fileName: string): Promise<void> {
  const isPdf = /\.pdf$/i.test(fileName)
  // A new tab has to be opened while the click is still happening, or the
  // browser blocks it; the file is put in it once it has arrived.
  const tab = isPdf ? window.open("", "_blank") : null
  try {
    const bytes = await fetchBytes(path)
    const url = URL.createObjectURL(new Blob([bytes], { type: isPdf ? "application/pdf" : "application/octet-stream" }))
    if (tab) {
      tab.location.href = url
    } else {
      const a = document.createElement("a")
      a.href = url
      a.download = fileName
      document.body.appendChild(a)
      a.click()
      a.remove()
    }
    // The tab or the save has what it needs by then.
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  } catch (e) {
    tab?.close()
    const status = e instanceof Error && "statusCode" in e ? (e as { statusCode: number }).statusCode : 0
    toast.error(`Couldn't open "${fileName}"${status ? ` (${status})` : ""}`)
  }
}
