// components/contact-support/whatsAppAttachments.ts
// What the WhatsApp widgets accept as attachments, on a new message
// (WhatsAppTicketPanel) and on a reply (WhatsAppTicketLookup). Matches the
// server's rules (uploadCommentAttachments / commentAttachmentFileFilter) —
// checked here too so the visitor hears about a bad file straight away instead
// of after a failed upload.
const MAX_FILES = 5
const MAX_FILE_MB = 10
const ALLOWED_FILE_NAME = /\.(pdf|docx?|xlsx?|png|jpe?g|webp)$/i

export const ATTACHMENT_ACCEPT =
  "image/png,image/jpeg,image/webp,application/pdf,.doc,.docx,.xls,.xlsx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

export const ATTACHMENT_HINT = `Images, PDF, Word or Excel — up to ${MAX_FILES}, ${MAX_FILE_MB} MB each`

// The list after adding what was just picked, and what to tell the visitor if
// something couldn't be added.
export function addPickedFiles(current: File[], picked: File[]): { files: File[]; error: string | null } {
  const wrongType = picked.find((f) => !ALLOWED_FILE_NAME.test(f.name))
  if (wrongType) {
    return { files: current, error: `"${wrongType.name}" can't be attached — only images, PDF, Word or Excel files.` }
  }
  const tooBig = picked.find((f) => f.size > MAX_FILE_MB * 1024 * 1024)
  if (tooBig) return { files: current, error: `"${tooBig.name}" is over ${MAX_FILE_MB} MB.` }

  const combined = [...current, ...picked]
  return {
    files: combined.slice(0, MAX_FILES),
    error: combined.length > MAX_FILES ? `Up to ${MAX_FILES} files per message — the extras were left out.` : null,
  }
}
