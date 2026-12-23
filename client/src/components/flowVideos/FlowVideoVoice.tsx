import { useState, type RefObject } from "react"
import { Loader2, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useFlowVideoNarrations, useFlowVideoTranscript } from "@/hooks/useFlowVideos"
import type { FlowVideo, PlayableNarration } from "@/types/flowVideo.types"
import { NarrationDialog } from "./NarrationDialog"
import { useCanChangeVideo } from "./useCanChangeVideo"
import { VoiceControl } from "./VoiceControl"

// The voice picker for a video of one of the team's projects: with its AI voices and transcript
// loaded, and "AI voices" (record, record again, delete, open the video with it) for the person who
// shared the video or the project's team lead.
export function FlowVideoVoice({ video, player }: { video: FlowVideo; player: RefObject<HTMLVideoElement | null> }) {
  const { data: transcript } = useFlowVideoTranscript(video.id, Boolean(video.hasTranscript))
  const { data: narrations = [] } = useFlowVideoNarrations(video.id)
  const canChange = useCanChangeVideo(video)
  const [managing, setManaging] = useState(false)
  const recording = narrations.some((n) => n.status === "working")
  const text = (video.hasTranscript && transcript) || null
  // Without a transcript there is nothing to record; voices recorded before can still be deleted.
  const manage =
    canChange && (text || narrations.length > 0) ? (
      <Button type="button" variant="outline" size="sm" onClick={() => setManaging(true)} data-cy="flow-video-ai-voices">
        {recording ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
        {recording ? "Recording a voice…" : "AI voices"}
      </Button>
    ) : undefined

  return (
    <>
      <VoiceControl key={video.id} player={player} transcript={text} narrations={narrations.filter((n): n is typeof n & PlayableNarration => Boolean(n.audioUrl))} manage={manage} />
      <NarrationDialog video={video} open={managing} onOpenChange={setManaging} narrations={narrations} hasTranscript={Boolean(text)} />
    </>
  )
}
