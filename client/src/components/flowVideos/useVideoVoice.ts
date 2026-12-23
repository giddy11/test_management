import { useEffect, useRef, useState, type RefObject } from "react"
import { lineAt, speakingPieces, speakingRate, spokenLines } from "@/lib/readAloud"

// Playing a flow video with another voice in place of its own sound. The video stays in charge:
// the voice follows it when it plays, pauses, jumps or changes speed.
//   • useNarrationAudio  an AI narration: a recorded track the length of the video
//   • useReadAloud       the transcript read by one of the browser's own voices, line by line

type Player = RefObject<HTMLVideoElement | null>

// Keeps the video's own sound off, and hands what the person does with the player's volume and
// mute button to the other voice instead. Returns what puts the video's sound back as it was.
function takeOverSound(video: HTMLVideoElement, apply: (volume: number, muted: boolean) => void): () => void {
  const wasMuted = video.muted
  let volume = video.volume
  let muted = false
  const changed = () => {
    if (video.volume !== volume) {
      volume = video.volume
      muted = volume === 0
    } else if (video.muted) {
      return // our own doing
    } else {
      muted = !muted // the player's mute button
    }
    video.muted = true
    apply(volume, muted)
  }
  video.muted = true
  apply(volume, muted)
  video.addEventListener("volumechange", changed)
  return () => {
    video.removeEventListener("volumechange", changed)
    video.muted = wasMuted
  }
}

// How far the track may be from the video before it is moved, in seconds. Less isn't noticeable, and
// each move is a small break in the sound.
const DRIFT = 0.3

const FOLLOWED = ["play", "playing", "pause", "waiting", "seeking", "seeked", "ratechange", "ended", "timeupdate"] as const

// Plays `urls` (the same track in the formats it comes in, best first) with the video. Null = off.
// `onFail`: none of them could be played.
export function useNarrationAudio(player: Player, urls: string[] | null, onFail: () => void) {
  const fail = useRef(onFail)
  useEffect(() => {
    fail.current = onFail
  })
  const key = urls?.join("\n") ?? ""

  useEffect(() => {
    const video = player.current
    if (!video || !key) return
    const audio = document.createElement("audio")
    audio.preload = "auto"
    const giveBack = takeOverSound(video, (volume, muted) => {
      audio.volume = volume
      audio.muted = muted
    })

    const follow = (event?: Event) => {
      if (audio.playbackRate !== video.playbackRate) audio.playbackRate = video.playbackRate
      const over = Number.isFinite(audio.duration) && video.currentTime >= audio.duration - 0.05
      // While the track itself is loading, moving it again would only start the loading over.
      const loading = audio.readyState < 3 && event?.type === "timeupdate"
      if (!over && !loading && Math.abs(audio.currentTime - video.currentTime) > DRIFT) audio.currentTime = video.currentTime
      // Not playing, jumping, or waiting for the picture: the voice waits too.
      if (over || video.paused || video.ended || video.seeking || video.readyState < 3) audio.pause()
      else if (audio.paused) void audio.play().catch(() => undefined) // a browser may refuse to start sound on its own
    }

    const waiting = key.split("\n")
    const loadNext = () => {
      const url = waiting.shift()
      if (!url) return fail.current()
      audio.src = url
      follow()
    }
    audio.addEventListener("error", loadNext)
    audio.addEventListener("loadedmetadata", follow)
    FOLLOWED.forEach((e) => video.addEventListener(e, follow))
    loadNext()

    return () => {
      FOLLOWED.forEach((e) => video.removeEventListener(e, follow))
      audio.removeEventListener("error", loadNext)
      audio.removeEventListener("loadedmetadata", follow)
      audio.pause()
      audio.removeAttribute("src")
      audio.load() // lets go of the download
      giveBack()
    }
  }, [player, key])
}

const synthesis = () => (typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null)

// The voices this browser can speak in: the person's own language first. Some browsers only know
// them a moment after the page loads.
export function useBrowserVoices(): SpeechSynthesisVoice[] {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([])
  useEffect(() => {
    const synth = synthesis()
    if (!synth) return
    const read = () => setVoices(synth.getVoices())
    read()
    synth.addEventListener?.("voiceschanged", read)
    return () => synth.removeEventListener?.("voiceschanged", read)
  }, [])
  return voices
}

// A line that began less than this long before the video was started or moved is said from its start.
const JUST_BEGUN = 1.5

// Reads the transcript aloud in this browser voice (null = off), each line as the video reaches it.
export function useReadAloud(player: Player, transcript: string | null, voiceURI: string | null) {
  useEffect(() => {
    const video = player.current
    const synth = synthesis()
    if (!video || !synth || !voiceURI || !transcript) return
    const lines = spokenLines(transcript)
    const voice = synth.getVoices().find((v) => v.voiceURI === voiceURI) ?? null

    let sound = { volume: 1, muted: false }
    let line = -1 // the last line begun
    let said = 0 // how many of its characters have been said, for picking it up after a pause
    let turn = 0 // goes up whenever what is being said is dropped, so its late events are ignored
    let timer = 0
    let moving = false // from "seeking" to "seeked": a time reported in between isn't one to speak at

    const quiet = () => {
      turn++
      window.clearTimeout(timer)
      synth.cancel()
    }
    const say = (from: number) => {
      const mine = turn
      const words = lines[line].text.slice(from)
      const end = lines[line + 1]?.at ?? (Number.isFinite(video.duration) ? video.duration : lines[line].at + 15)
      const rate = speakingRate(words, end - Math.max(lines[line].at, video.currentTime), video.playbackRate)
      const spoken = line
      let offset = from
      for (const piece of speakingPieces(words)) {
        const start = offset
        offset += piece.length
        const u = new SpeechSynthesisUtterance(piece)
        u.voice = voice
        if (voice) u.lang = voice.lang
        u.rate = rate
        u.volume = sound.muted ? 0 : sound.volume
        const reached = (chars: number) => {
          if (mine === turn && spoken === line) said = chars
        }
        u.onboundary = (e) => reached(start + e.charIndex)
        u.onend = () => reached(start + piece.length)
        synth.speak(u)
      }
    }
    // The video got to a new line. The one before may still be finishing: this one waits its turn,
    // unless another is waiting already (the voice is too far behind), which is then dropped.
    const tick = () => {
      if (video.paused || video.ended || moving) return
      const now = lineAt(lines, video.currentTime)
      if (now <= line) return
      if (synth.pending) quiet()
      line = now
      said = 0
      say(0)
    }
    // Some browsers lose what they are told to say right after being told to stop.
    const soon = (fn: () => void) => {
      quiet()
      timer = window.setTimeout(fn, 60)
    }
    // Started: carry on in the middle of the line it was paused in, else from the line just begun.
    const start = () => {
      if (video.paused || moving) return
      const now = lineAt(lines, video.currentTime)
      const unfinished = now >= 0 && now === line && said < lines[line].text.length
      soon(() => {
        if (unfinished) say(said)
        else tick()
      })
    }
    // Moved: the line it lands in is said only if it has just begun (pressing a line does that).
    const moved = () => {
      moving = video.seeking // still true when it was moved again meanwhile
      if (moving) return
      const now = lineAt(lines, video.currentTime)
      const fresh = now >= 0 && video.currentTime - lines[now].at <= JUST_BEGUN
      line = fresh ? now - 1 : now
      said = Number.MAX_SAFE_INTEGER
      soon(tick)
    }
    const giveBack = takeOverSound(video, (volume, muted) => {
      const silenced = muted !== sound.muted
      sound = { volume, muted }
      // Volume can't change in the middle of a line; muting has to be heard at once.
      if (silenced && !video.paused) start()
    })

    const on: [string, () => void][] = [
      ["play", start],
      ["pause", quiet],
      [
        "seeking",
        () => {
          moving = true
          quiet()
        },
      ],
      ["seeked", moved],
      ["ended", quiet],
      ["timeupdate", tick],
    ]
    on.forEach(([e, fn]) => video.addEventListener(e, fn))
    moved()

    return () => {
      on.forEach(([e, fn]) => video.removeEventListener(e, fn))
      quiet()
      giveBack()
    }
  }, [player, transcript, voiceURI])
}
