import { Link } from "react-router-dom"
import { Folder } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"

interface ProjectBadgeProps {
  name?: string | null
  to?: string
  onClick?: () => void
  className?: string
}

export function ProjectBadge({ name, to, onClick, className }: ProjectBadgeProps) {
  if (!name) return null
  const badge = (
    <Badge
      variant="outline"
      className={cn(
        "gap-1 border-primary/40 font-medium text-foreground",
        to && "hover:bg-primary/10",
        className
      )}
      data-cy="project-badge"
    >
      <Folder className="size-3 shrink-0 text-primary" />
      <span className="truncate">{name}</span>
    </Badge>
  )
  return to ? (
    <Link to={to} onClick={onClick} className="inline-flex max-w-full">
      {badge}
    </Link>
  ) : (
    badge
  )
}
