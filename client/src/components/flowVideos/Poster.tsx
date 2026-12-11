import { useState } from "react"
import { MonitorPlay } from "lucide-react"
import { cn } from "@/lib/utils"
import type { FlowVideo } from "@/types/flowVideo.types"
import { posterUrl } from "./media"

// A video's still: the frame made at upload, or a calm placeholder.
export function Poster({ video, className, iconSize = "size-8" }: { video: Pick<FlowVideo, "fileUrl">; className?: string; iconSize?: string }) {
  const src = posterUrl(video.fileUrl)
  const [failed, setFailed] = useState(false)
  return (
    <div className={cn("relative overflow-hidden bg-gradient-to-br from-slate-800 via-slate-900 to-indigo-950", className)}>
      {src && !failed ? (
        <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} className="absolute inset-0 size-full object-cover" />
      ) : (
        // No still yet (being made, or not a Cloudinary video): a calm placeholder.
        <div className="absolute inset-0 flex items-center justify-center">
          <MonitorPlay className={cn("text-white/30", iconSize)} />
        </div>
      )}
    </div>
  )
}
