// components/landing/Wordmark.tsx — the ServiceDesk4u lockup, matching the mark used
// in the app sidebar and the docs header.
import { Link } from "react-router-dom"
import { LogoMark, LogoName } from "@/components/shared/Logo"
import { cn } from "@/lib/utils"

interface WordmarkProps {
  /** Optional line under the name, e.g. the page this header belongs to. */
  tagline?: string
  className?: string
}

export function Wordmark({ tagline, className }: WordmarkProps) {
  return (
    <Link
      to="/"
      className={cn(
        "flex items-center gap-2.5 rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
        className,
      )}
    >
      <LogoMark className="size-8" />
      <span className="leading-tight">
        <LogoName className="h-3.5" />
        {tagline && (
          <span className="hidden text-xs text-muted-foreground sm:block">
            {tagline}
          </span>
        )}
      </span>
    </Link>
  )
}
