// src/sidepanel/sound.ts — the sound of a flow video: the presenter's voice from
// the microphone, the shared tab's own sound, or both, mixed into one track.
// The same as the web app's client/src/lib/recordingSound.ts (keep them alike).

export interface Sound {
  // The screen's video plus the mixed sound (or the video alone).
  stream: MediaStream
  voice: boolean // the microphone is in it
  tabSound: boolean // the shared tab's or screen's sound is in it
  micError: string | null // why the voice isn't in it, when it was asked for
  // How loud the voice is right now, 0–1 (for a level meter).
  level(): number
  // Stops the microphone and the mixer (the screen's tracks are the caller's).
  stop(): void
}

export function micErrorText(e: unknown): string {
  const name = (e as { name?: string })?.name
  if (name === "NotAllowedError" || name === "SecurityError") return "the microphone wasn't allowed"
  if (name === "NotFoundError" || name === "OverconstrainedError") return "no microphone was found"
  if (name === "NotReadableError") return "the microphone is in use by another app"
  return "the microphone couldn't be opened"
}

// `screen` comes from getDisplayMedia (with audio when the tab's sound was asked
// for: the browser adds it only if the tester ticks "Share tab audio").
export async function addSound(screen: MediaStream, wantVoice: boolean): Promise<Sound> {
  let mic: MediaStream | null = null
  let micError: string | null = null
  if (wantVoice) {
    try {
      mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
    } catch (e) {
      micError = micErrorText(e)
    }
  }
  const tabSound = screen.getAudioTracks().length > 0
  const video = screen.getVideoTracks()
  if (!mic && !tabSound) {
    return { stream: new MediaStream(video), voice: false, tabSound: false, micError, level: () => 0, stop: () => undefined }
  }

  // One track for the recorder: MediaRecorder records only the first audio track.
  const ctx = new AudioContext()
  await ctx.resume().catch(() => undefined)
  const out = ctx.createMediaStreamDestination()
  const analyser = ctx.createAnalyser()
  analyser.fftSize = 512
  if (mic) {
    const source = ctx.createMediaStreamSource(mic)
    source.connect(out)
    source.connect(analyser)
  }
  if (tabSound) ctx.createMediaStreamSource(new MediaStream(screen.getAudioTracks())).connect(out)
  const samples = new Uint8Array(analyser.fftSize)

  return {
    stream: new MediaStream([...video, ...out.stream.getAudioTracks()]),
    voice: Boolean(mic),
    tabSound,
    micError,
    level: () => {
      if (!mic) return 0
      analyser.getByteTimeDomainData(samples)
      let peak = 0
      for (const s of samples) peak = Math.max(peak, Math.abs(s - 128))
      return Math.min(1, (peak / 128) * 1.6)
    },
    stop: () => {
      mic?.getTracks().forEach((t) => t.stop())
      void ctx.close().catch(() => undefined)
    },
  }
}
