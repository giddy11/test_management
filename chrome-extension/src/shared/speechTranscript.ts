// src/shared/speechTranscript.ts
// Writes down what the presenter says while a flow video is recorded, using the
// browser's own speech recognition (the Web Speech API: Chrome and Edge have it).
// The same as the web app's lib/speechTranscript.ts and lib/transcript.ts: the
// transcript format must stay alike, because the web app reads it back.
//
// It runs in the recording tab (recorder/recorder.ts), next to the recorder and on
// the same microphone, and only produces text: the video's own sound is recorded
// as before. Each stretch of speech becomes one "[m:ss] words" line, stamped with
// when the presenter began it, counted from `startedAt`.
//
// What it can't promise, and the callers say so: the browser's recognition is an
// online service in Chrome and Edge (the voice goes to Google / Microsoft), it
// hears only the microphone (not the tab's sound), and it can stop on its own, so
// it is started again whenever it ends while recording goes on.

// The most a transcript holds (the server's limit: TRANSCRIPT_MAX).
export const TRANSCRIPT_MAX = 100_000;

// "0:05", "12:30" or "1:02:03".
export function stamp(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const rest = String(s % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}

// One line of a transcript: "[0:05] words".
export const transcriptLine = (seconds: number, text: string): string => `[${stamp(seconds)}] ${text.replace(/\s+/g, " ").trim()}`;

// The parts of the Web Speech API this uses (TypeScript's DOM types don't have them).
interface SpeechAlternative {
  transcript: string;
}
interface SpeechResult {
  isFinal: boolean;
  0: SpeechAlternative;
}
interface SpeechResultEvent {
  resultIndex: number;
  results: ArrayLike<SpeechResult>;
}
interface Recognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onresult: ((e: SpeechResultEvent) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionConstructor = new () => Recognition;

const constructorOf = (): RecognitionConstructor | null => {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

// Whether this browser can write a transcript while recording.
export const canTranscribe = (): boolean => constructorOf() !== null;

export interface TranscriptState {
  // The finished lines so far.
  lines: string[];
  // The words being said right now, not settled yet.
  interim: string;
  // Why it stopped listening, when it did (null while it is fine).
  problem: string | null;
}

export interface Transcriber {
  // Stops listening and returns the transcript (it waits a moment for the last
  // words), and why it stopped early if it did.
  finish(): Promise<{ text: string; problem: string | null }>;
  // Stops and forgets everything (the recording was thrown away).
  abort(): void;
}

// Errors that no restart will fix, with what to tell the presenter.
const FATAL: Record<string, string> = {
  "not-allowed": "the browser didn't allow speech recognition (allow the microphone for the extension)",
  "service-not-allowed": "the browser's speech service isn't available",
  "audio-capture": "no microphone was found",
  "language-not-supported": "your language isn't supported",
  network: "the speech service couldn't be reached (it needs an internet connection)",
};

// The browser ends a session after a stretch of silence, and it is started again:
// a presenter clicking through steps without talking is normal, however long. What
// isn't normal is a session that dies at once, over and over (a blocked or broken
// speech service): after this many in a row, give up.
const MAX_QUICK_ENDS = 8;
const QUICK_END_MS = 1500;
const RESTART_AFTER_MS = 250;
// How long finish() waits for the browser to hand over the last words.
const FINISH_WAIT_MS = 1500;

export function startTranscribing({
  startedAt,
  lang = typeof navigator !== "undefined" ? navigator.language : "en-US",
  onUpdate,
}: {
  // When the recording began (Date.now()), so a line's time is how far in it was said.
  startedAt: number;
  lang?: string;
  onUpdate: (state: TranscriptState) => void;
}): Transcriber | null {
  const Ctor = constructorOf();
  if (!Ctor) return null;

  const lines: string[] = [];
  let interim = "";
  let problem: string | null = null;
  // When the words being said now began, in seconds into the recording.
  let spokeAt: number | null = null;
  let stopping = false;
  let giveUp = false;
  let quickEnds = 0;
  let listeningSince = 0;
  let recognition: Recognition | null = null;
  let restartTimer: ReturnType<typeof setTimeout> | undefined;
  let whenEnded: (() => void) | null = null;

  const now = () => (Date.now() - startedAt) / 1000;
  const publish = () => onUpdate({ lines: [...lines], interim, problem });
  const keep = (text: string, at: number | null) => {
    const clean = text.replace(/\s+/g, " ").trim();
    if (clean) lines.push(transcriptLine(at ?? now(), clean));
  };

  const listen = () => {
    recognition = new Ctor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = lang;
    recognition.maxAlternatives = 1;

    recognition.onresult = (e) => {
      quickEnds = 0;
      let unsettled = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const result = e.results[i]!;
        const text = result[0]?.transcript ?? "";
        if (result.isFinal) {
          keep(text, spokeAt);
          spokeAt = null;
        } else {
          if (spokeAt === null && text.trim()) spokeAt = now();
          unsettled += text;
        }
      }
      interim = unsettled.trim();
      publish();
    };

    recognition.onerror = (e) => {
      const why = e.error ?? "";
      if (FATAL[why]) {
        problem = `Not writing a transcript: ${FATAL[why]}.`;
        giveUp = true;
        publish();
      }
      // "no-speech" and "aborted" are the browser's way of ending a quiet stretch: onend restarts it.
    };

    recognition.onend = () => {
      // Words that were still unsettled when it ended count.
      if (interim) {
        keep(interim, spokeAt);
        interim = "";
        spokeAt = null;
        publish();
      }
      if (stopping || giveUp) {
        whenEnded?.();
        return;
      }
      quickEnds = Date.now() - listeningSince < QUICK_END_MS ? quickEnds + 1 : 0;
      if (quickEnds > MAX_QUICK_ENDS) {
        problem = "Not writing a transcript: the browser's speech recognition keeps stopping.";
        giveUp = true;
        publish();
        whenEnded?.();
        return;
      }
      restartTimer = setTimeout(() => {
        try {
          listen();
        } catch {
          problem = "Not writing a transcript: speech recognition couldn't be started again.";
          giveUp = true;
          publish();
        }
      }, RESTART_AFTER_MS);
    };

    listeningSince = Date.now();
    recognition.start();
  };

  try {
    listen();
  } catch {
    // Some browsers refuse to start it (a policy, or another tab is using it).
    return null;
  }

  return {
    finish: () =>
      new Promise<{ text: string; problem: string | null }>((resolve) => {
        stopping = true;
        clearTimeout(restartTimer);
        const done = () => {
          whenEnded = null;
          clearTimeout(timer);
          resolve({ text: lines.join("\n").slice(0, TRANSCRIPT_MAX), problem });
        };
        // The browser fires "end" after handing over the last results; don't wait forever for it.
        const timer = setTimeout(done, FINISH_WAIT_MS);
        whenEnded = done;
        if (!recognition) return done();
        try {
          recognition.stop();
        } catch {
          done();
        }
      }),
    abort: () => {
      stopping = true;
      clearTimeout(restartTimer);
      whenEnded = null;
      try {
        recognition?.abort();
      } catch {
        /* already stopped */
      }
      recognition = null;
    },
  };
}
