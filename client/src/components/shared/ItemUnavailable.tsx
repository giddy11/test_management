import { Link } from "react-router-dom"
import { FileX } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ApiError } from "@/transport/http"

interface Props {
  // What the page was meant to show, lowercase: "bug", "feature request".
  what: string
  // Why it could not be loaded, as the query reported it.
  error?: unknown
  // Where "back" goes, and what to call it.
  backTo: string
  backLabel: string
  onRetry?: () => void
}

// What a detail page shows when its item cannot be opened — most often because it
// was deleted after a notification, email or shared link to it went out. Without
// this the page rendered nothing at all.
//
//   404  the item is gone (deleted, or never existed)
//   403  it exists, but in a project this person is not on (any more)
//   else the request itself failed (offline, server error): worth another try
export function ItemUnavailable({ what, error, backTo, backLabel, onRetry }: Props) {
  const status = error instanceof ApiError ? error.statusCode : undefined
  const failed = status !== undefined && status !== 404 && status !== 403

  const title = failed
    ? `Couldn't load this ${what}`
    : status === 403
      ? `You can't open this ${what}`
      : `This ${what} no longer exists`
  const detail = failed
    ? "Check your connection and try again."
    : status === 403
      ? "It's in a project you don't have access to, or you were removed from it."
      : "It was deleted, so there is nothing left to open at this link."

  // With no access to the project there is no point sending someone back into it.
  const to = status === 403 ? "/projects" : backTo
  const label = status === 403 ? "Back to projects" : backLabel

  return (
    <div
      className="flex min-h-[45vh] flex-col items-center justify-center gap-3 px-4 text-center"
      role="status"
      data-cy="item-unavailable"
    >
      <div className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <FileX className="size-6" />
      </div>
      <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
      <p className="max-w-sm text-sm text-muted-foreground">{detail}</p>
      <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
        {failed && onRetry && (
          <Button variant="outline" onClick={onRetry} data-cy="item-unavailable-retry">
            Try again
          </Button>
        )}
        <Button asChild variant={failed ? "ghost" : "outline"}>
          <Link to={to}>{label}</Link>
        </Button>
      </div>
    </div>
  )
}
