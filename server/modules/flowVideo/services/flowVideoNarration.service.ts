// modules/flowVideo/services/flowVideoNarration.service.ts
// AI narration of a flow video (feature flow_video_narration): the transcript read aloud in one of
// the AI's voices, as an audio track the video plays with in place of its own sound. The video is
// never touched; the track is stored beside it, one per voice, and each viewer chooses which to hear.
//
// Recording a track takes a while (a request to the speech model per line), so the request returns
// at once with a row marked 'working' and the work carries on in this process; the page asks again
// every few seconds. A row that stopped being updated (the server restarted) is called failed when
// it is next read. A request that fails costs nobody tokens (AiService), and a person who deletes a
// narration while it is being recorded just has the finished track thrown away.
//
// Who: reading follows the video (anyone who can open the project). Making and deleting a track
// changes the video's page and spends the organisation's AI, so it is for who shared the video or
// the project's team lead, as editing the video is. AI use needs ai.use (at the route).
import { AiService } from "../../ai/services/ai.service";
import { AiRequestError } from "../../ai/domain/aiErrors";
import type { Actor } from "../../../shared/types/actor";
import {
  MAX_NARRATION_CLIPS,
  MAX_NARRATION_SECONDS,
  NARRATION_VOICES,
  buildTrack,
  isNarrationVoice,
  narrationPlan,
  timingNote,
  toSamples,
  toWav,
  type NarrationPlan,
} from "../domain/narrationTrack";
import { transcriptHash } from "../domain/userFlow";

const { FlowVideoRepository } = require("../repositories/flowVideo.repository");
const { FlowVideoNarrationRepository } = require("../repositories/flowVideoNarration.repository");
const { FlowVideoService } = require("./flowVideo.service");
const { StorageService } = require("../../../shared/services/storage.service");
const { ActivityService } = require("../../activity/services/activity.service");
const { AppError } = require("../../../shared/errors/AppError");

export const NARRATION_FEATURE = "flow_video_narration" as const;
const CLOUDINARY_FOLDER = "testmate/flow-narrations";
// A 'working' row that hasn't moved for this long is not being worked on any more.
const STALE_WORKING_MS = 15 * 60_000;
// How often progress is written down while recording.
const PROGRESS_EVERY_MS = 1_500;

interface NarrationRow {
  id: string;
  flowVideoId: string;
  voice: string;
  status: "working" | "ready" | "failed";
  error: string | null;
  note: string | null;
  linesTotal: number;
  linesDone: number;
  audioUrl: string | null;
  audioPublicId: string | null;
  bytes: number;
  durationMs: number | null;
  transcriptHash: string;
  provider: string | null;
  model: string | null;
  createdAt: Date;
  updatedAt: Date;
}

// What a person is told when it didn't work: the AI's own refusal wording, else something plain.
const isUniqueViolation = (err: unknown): boolean => {
  const e = err as { code?: string; driverError?: { code?: string } } | null;
  return (e?.code ?? e?.driverError?.code) === "23505";
};
const alreadyRecording = () => new AppError("This voice is already being recorded for this video.", 409);
const messageOf = (err: unknown): string =>
  (err instanceof AppError || err instanceof AiRequestError ? (err as Error).message : "The voice couldn't be recorded. Try again.").slice(0, 300);

export class FlowVideoNarrationService {
  static Instance = new FlowVideoNarrationService();

  constructor(
    private readonly videos = FlowVideoRepository.Instance,
    private readonly narrations = FlowVideoNarrationRepository.Instance,
    private readonly videoService = FlowVideoService.Instance,
    private readonly ai: Pick<AiService, "speak" | "status"> = AiService.Instance,
    private readonly storage = StorageService.Instance,
    // Where a recording goes after the request has been answered. Tests wait for it.
    private readonly start: (job: Promise<void>) => void = (job) => void job
  ) {}

  // The voices to choose from.
  voices() {
    return { provider: "gemini" as const, voices: NARRATION_VOICES };
  }

  // The video's narrations, each with whether the transcript has changed since it was recorded.
  async list(actor: Actor, id: string) {
    // Reading the transcript is also the access check.
    const transcript: string | null = await this.videoService.getTranscript(actor, id);
    const video = await this.videos.findById(id);
    const current = transcript ? transcriptHash(transcript) : null;
    const rows: NarrationRow[] = await this.narrations.findByVideo(id);
    const out: { row: NarrationRow; stale: boolean; narratedUrl: string | null }[] = [];
    for (const found of rows) {
      let row = found;
      if (row.status === "working" && Date.now() - new Date(row.updatedAt).getTime() > STALE_WORKING_MS) {
        row = await this.narrations.update(row.id, {
          // An earlier track in this voice is still good.
          status: row.audioUrl ? "ready" : "failed",
          error: "It didn't finish: the server restarted or the voice service stopped answering. Try again.",
        });
      }
      out.push({
        row,
        stale: Boolean(row.audioUrl) && current !== row.transcriptHash,
        narratedUrl: this.storage.narratedVideoUrl(video.fileUrl, row.audioPublicId),
      });
    }
    return out;
  }

  // Starts recording the transcript in a voice. Returns the row ('working'); the page follows it with list().
  async create(actor: Actor, id: string, { voice }: { voice: string }) {
    // The same gate as editing the video, before anything is asked of the AI.
    const video = await this.videoService.findManageable(actor, id, "narrate");
    if (!isNarrationVoice(voice)) throw new AppError("That voice isn't one of the choices.", 422);

    const transcript: string | null = await this.videos.findTranscript(video.id);
    const plan = transcript ? narrationPlan(transcript, video.durationSeconds ?? null) : null;
    if (!transcript || !plan) {
      throw new AppError("This video has no transcript to read aloud. Add one first: a line for each stretch of speech, starting with its time like [0:05].", 422);
    }
    if (plan.totalSeconds > MAX_NARRATION_SECONDS) {
      throw new AppError(`Videos longer than ${MAX_NARRATION_SECONDS / 60} minutes can't be narrated yet.`, 422);
    }
    const texts = plan.items.flatMap((i) => i.chunks);
    if (texts.length > MAX_NARRATION_CLIPS) {
      throw new AppError(`This transcript has too many lines to read aloud (${texts.length}; the most is ${MAX_NARRATION_CLIPS}). Shorten it and try again.`, 422);
    }

    // Before a row is made: no key for a voice, no recording.
    const status = await this.ai.status(actor, NARRATION_FEATURE);
    if (!status.available) {
      throw new AppError("AI voices need a Google Gemini key. An admin can add one in Settings → AI.", 422);
    }

    const existing: NarrationRow | null = await this.narrations.findByVideoAndVoice(video.id, voice);
    if (existing?.status === "working" && Date.now() - new Date(existing.updatedAt).getTime() < STALE_WORKING_MS) {
      throw alreadyRecording();
    }
    const hash = transcriptHash(transcript);
    const previousAudio = existing?.audioPublicId ?? null;
    // Asking again keeps the old track playable until the new one is ready (and if it fails).
    const row: NarrationRow = existing
      ? await this.narrations.update(existing.id, { status: "working", error: null, linesTotal: texts.length, linesDone: 0 })
      : await this.narrations
          .create({
            flowVideoId: video.id,
            voice,
            status: "working",
            linesTotal: texts.length,
            linesDone: 0,
            transcriptHash: hash,
            createdById: actor.id,
          })
          // Two clicks at once: the unique index let only one through.
          .catch((err: unknown) => {
            throw isUniqueViolation(err) ? alreadyRecording() : err;
          });

    this.start(this.record(actor, video, row, plan, hash, previousAudio));
    return {
      row,
      stale: Boolean(row.audioUrl) && row.transcriptHash !== hash,
      narratedUrl: this.storage.narratedVideoUrl(video.fileUrl, row.audioPublicId) as string | null,
    };
  }

  async remove(actor: Actor, id: string, narrationId: string) {
    const video = await this.videoService.findManageable(actor, id, "remove the narration of");
    const row: NarrationRow | null = await this.narrations.findById(narrationId);
    if (!row || row.flowVideoId !== video.id) throw new AppError("Narration not found", 404);
    // Storage first, then the row: a failed delete leaves it listed to try again.
    if (row.audioPublicId) await this.storage.deleteVideo(row.audioPublicId);
    await this.narrations.delete(row.id);
  }

  // The stored audio of these videos' narrations, for the caller to delete after the rows are gone.
  publicIdsOf(videoIds: string[]): Promise<string[]> {
    return this.narrations.publicIdsByVideos(videoIds);
  }

  // ── The recording (after the request has been answered) ─────────────────────

  private async record(
    actor: Actor,
    video: { id: string; title: string; projectId: string; filePublicId: string | null; durationSeconds: number | null },
    row: NarrationRow,
    plan: NarrationPlan,
    hash: string,
    previousAudio: string | null
  ): Promise<void> {
    let stored: { publicId: string; url: string } | null = null;
    try {
      const texts = plan.items.flatMap((i) => i.chunks);
      let writtenAt = 0;
      const spoken = await this.ai.speak(actor, {
        feature: NARRATION_FEATURE,
        projectId: video.projectId,
        voice: row.voice,
        texts,
        concurrency: 2,
        timeoutMs: 90_000,
        onProgress: (done) => {
          // Not every line: a write each time would be most of the work.
          if (Date.now() - writtenAt < PROGRESS_EVERY_MS && done < texts.length) return;
          writtenAt = Date.now();
          this.narrations.update(row.id, { linesDone: done }).catch(() => undefined);
        },
      });

      let next = 0;
      const items = plan.items.map((item) => ({ at: item.at, clips: item.chunks.map(() => toSamples(spoken.clips[next++] as Buffer)) }));
      const track = buildTrack(items, spoken.sampleRate, plan.totalSeconds);
      const wav = toWav(track.samples, spoken.sampleRate);
      const uploaded: { publicId: string; url: string } = await this.storage.uploadAudio(wav, { folder: CLOUDINARY_FOLDER, mp3Copy: true });
      stored = uploaded;

      // The person may have deleted it, or the video, while it was being recorded.
      if (!(await this.narrations.findById(row.id))) {
        await this.storage.deleteVideo(uploaded.publicId).catch(() => undefined);
        return;
      }
      await this.narrations.update(row.id, {
        status: "ready",
        error: null,
        note: timingNote(track),
        linesDone: texts.length,
        audioUrl: uploaded.url,
        audioPublicId: uploaded.publicId,
        bytes: wav.length,
        durationMs: Math.round((track.samples.length / spoken.sampleRate) * 1000),
        transcriptHash: hash,
        provider: spoken.provider,
        model: spoken.model.slice(0, 80),
      });
      // It belongs to the row now: nothing that goes wrong below may delete it.
      stored = null;
      if (previousAudio && previousAudio !== uploaded.publicId) await this.storage.deleteVideo(previousAudio).catch(() => undefined);
      // Have the video with this voice made now rather than when someone first asks for it. Best effort.
      this.storage.prepareNarratedVideo(video.filePublicId, uploaded.publicId).catch((e: Error) => console.warn("[flow-video] narrated video not prepared:", e.message));
      ActivityService.Instance.log(actor, {
        action: "flow_video.narrated",
        summary: `Recorded flow video "${video.title}" in the AI voice ${row.voice}`,
        entityType: "flow_video",
        entityId: video.id,
        metadata: { projectId: video.projectId, voice: row.voice },
      });
    } catch (err) {
      console.warn(`[flow-video] narration failed (video ${video.id}, voice ${row.voice}): ${err instanceof Error ? err.message : err}`);
      if (stored) await this.storage.deleteVideo(stored.publicId).catch(() => undefined);
      // Gone while it was being recorded: nothing to say it to.
      if (!(await this.narrations.findById(row.id).catch(() => null))) return;
      // An earlier track in this voice stays playable; the failure is shown beside it.
      await this.narrations
        .update(row.id, { status: previousAudio ? "ready" : "failed", error: messageOf(err) })
        .catch((e: Error) => console.error("[flow-video] couldn't record a narration failure:", e.message));
    }
  }
}
