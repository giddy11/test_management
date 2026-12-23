import { useMemo, useState, type ReactNode, type RefObject } from "react"
import { AudioLines } from "lucide-react"
import type { PlayableNarration } from "@/types/flowVideo.types"
import { narrationSources } from "./media"
import { useBrowserVoices, useNarrationAudio, useReadAloud } from "./useVideoVoice"

// Under a flow video: whose voice to hear it in. The original sound, one of the AI voices the team
// recorded for it, or the transcript read aloud by a voice this browser has. It is each viewer's own
// choice and changes nothing for anyone else. Shows nothing when there is no other voice to offer.
// `manage`: the button for recording AI voices, for the people who may.
// Give it a `key` per video, so another video starts with its own sound.
export function VoiceControl({
  player,
  narrations,
  transcript,
  manage,
}: {
  player: RefObject<HTMLVideoElement | null>
  narrations: PlayableNarration[]
  transcript: string | null
  manage?: ReactNode
}) {
  // "original", "ai:<narration id>" or "browser:<voice>".
  const [choice, setChoice] = useState("original")
  const [failed, setFailed] = useState(false)
  const all = useBrowserVoices()
  const { mine, others } = useMemo(() => {
    const language = (navigator.language || "en").split("-")[0].toLowerCase()
    const isMine = (v: SpeechSynthesisVoice) => v.lang.toLowerCase().startsWith(language)
    const voices = transcript ? all : []
    return { mine: voices.filter(isMine), others: voices.filter((v) => !isMine(v)) }
  }, [all, transcript])

  const narration = narrations.find((n) => choice === `ai:${n.id}`) ?? null
  const browserVoice = [...mine, ...others].find((v) => choice === `browser:${v.voiceURI}`) ?? null
  useNarrationAudio(player, narration ? narrationSources(narration.audioUrl) : null, () => {
    setChoice("original")
    setFailed(true)
  })
  useReadAloud(player, transcript, browserVoice?.voiceURI ?? null)

  if (!narrations.length && !mine.length && !others.length && !manage) return null

  const option = (v: SpeechSynthesisVoice) => (
    <option key={v.voiceURI} value={`browser:${v.voiceURI}`}>
      {v.name}
    </option>
  )
  return (
    <div className="space-y-1" data-cy="flow-video-voice">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex min-w-0 items-center gap-2 text-sm">
          <AudioLines className="size-4 shrink-0 text-muted-foreground" />
          <span className="shrink-0 font-medium">Voice</span>
          <select
            // A narration that was deleted, or a voice the browser no longer has, is the original again.
            value={narration || browserVoice ? choice : "original"}
            onChange={(e) => {
              setFailed(false)
              setChoice(e.target.value)
            }}
            className="h-8 w-56 min-w-0 max-w-full rounded-md border bg-background px-2 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
            data-cy="flow-video-voice-select"
          >
            <option value="original">Original sound</option>
            {narrations.length > 0 && (
              <optgroup label="AI voices">
                {narrations.map((n) => (
                  <option key={n.id} value={`ai:${n.id}`}>
                    {n.voice} (AI)
                  </option>
                ))}
              </optgroup>
            )}
            {mine.length > 0 && <optgroup label="Read by your browser">{mine.map(option)}</optgroup>}
            {others.length > 0 && <optgroup label="Read by your browser, other languages">{others.map(option)}</optgroup>}
          </select>
        </label>
        {manage}
      </div>
      {failed ? (
        <p role="alert" className="text-xs text-destructive" data-cy="flow-video-voice-error">
          That voice couldn't be played, so the original sound is back on.
        </p>
      ) : narration ? (
        <p className="text-xs text-muted-foreground">An AI voice reads the transcript. The video's own sound is off, any sound from the app included.</p>
      ) : browserVoice ? (
        <p className="text-xs text-muted-foreground">
          Your browser reads the transcript aloud. The video's own sound is off, any sound from the app included.
          {!browserVoice.localService && " This voice is an online one: the browser sends the words to the company that makes it."}
        </p>
      ) : null}
    </div>
  )
}
