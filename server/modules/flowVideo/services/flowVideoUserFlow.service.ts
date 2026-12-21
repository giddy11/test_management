// modules/flowVideo/services/flowVideoUserFlow.service.ts
// The user flow written from a flow video's transcript (feature flow_video_guide):
// a person presses "Generate user flow", the AI turns what was said into short
// ordered steps, and the result is saved on the video for everyone on the project.
//
// Who: reading follows the video (anyone who can open the project). Writing,
// editing or clearing it changes the video's page, so it is for who shared the
// video or the project's team lead, as editing the video is. AI use needs the
// ai.use permission (at the route) and runs on the organisation's or the person's
// own key, as any AI feature does. A request that fails costs nothing; one that
// works is saved. Turning a flow into a testing guide creates something new in the
// project, so it follows the guides' rule instead: anyone who can add to the project.
import { AiService } from "../../ai/services/ai.service";
import { ProjectService } from "../../project/services/project.service";
import { TestGuideService } from "../../testGuide/services/testGuide.service";
import { testGuideContentSchema } from "../../testGuide/validators/testGuideContent.schema";
import type { Actor } from "../../../shared/types/actor";
import {
  USER_FLOW_SYSTEM_PROMPT,
  buildUserFlowPrompt,
  finishUserFlow,
  stamp,
  transcriptHash,
  userFlowJsonSchema,
  userFlowReplySchema,
  type StoredUserFlow,
  type UserFlowEdit,
} from "../domain/userFlow";
import { userFlowToGuideContent } from "../domain/userFlowGuide";

const { FlowVideoRepository } = require("../repositories/flowVideo.repository");
const { FlowVideoService } = require("./flowVideo.service");
const { FlowVideoShotRepository } = require("../repositories/flowVideoShot.repository");
const { ActivityService } = require("../../activity/services/activity.service");
const { AppError } = require("../../../shared/errors/AppError");

// Under this the transcript says too little to make steps from.
const MIN_TRANSCRIPT_CHARS = 30;

// A stored flow as the page gets it: whether the transcript has changed since it
// was written, whether a person has edited it, and not the fingerprint it is
// worked out from.
export type UserFlowView = Omit<StoredUserFlow, "transcriptHash" | "editedAt"> & { stale: boolean; edited: boolean; editedAt: string | null };

const view = (flow: StoredUserFlow, transcript: string | null): UserFlowView => {
  const { transcriptHash: written, editedAt, ...rest } = flow;
  return { ...rest, editedAt: editedAt ?? null, edited: Boolean(editedAt), stale: !transcript || transcriptHash(transcript) !== written };
};

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

export class FlowVideoUserFlowService {
  static Instance = new FlowVideoUserFlowService();

  constructor(
    private readonly videos = FlowVideoRepository.Instance,
    private readonly videoService = FlowVideoService.Instance,
    private readonly projects: Pick<ProjectService, "getProject"> = ProjectService.Instance,
    private readonly ai: Pick<AiService, "generateJson"> = AiService.Instance,
    private readonly guides: Pick<TestGuideService, "create"> = TestGuideService.Instance,
    private readonly shots: { findByVideo(videoId: string): Promise<{ atMs: number; label: string }[]> } = FlowVideoShotRepository.Instance
  ) {}

  // The saved user flow, or null when none was written.
  async get(actor: Actor, id: string): Promise<UserFlowView | null> {
    const video = await this.videos.findById(id);
    if (!video) throw new AppError("Video not found", 404);
    await this.projects.getProject(actor, video.projectId); // access check
    const flow: StoredUserFlow | null = await this.videos.findUserFlow(video.id);
    if (!flow) return null;
    return view(flow, await this.videos.findTranscript(video.id));
  }

  async generate(actor: Actor, id: string) {
    // The same gate as editing the video, before anything is sent to the AI.
    const video = await this.videoService.findManageable(actor, id, "write a user flow for");
    const project = await this.projects.getProject(actor, video.projectId);

    const transcript: string | null = await this.videos.findTranscript(video.id);
    if (!transcript) throw new AppError("This video has no transcript yet. Add one (record with “Write a transcript as I talk”, or paste one in Edit) and try again.", 422);
    if (transcript.replace(/\[[\d:]+\]/g, "").trim().length < MIN_TRANSCRIPT_CHARS) {
      throw new AppError("The transcript is too short to write a user flow from. Add what was said and try again.", 422);
    }

    const result = await this.ai.generateJson(actor, {
      feature: "flow_video_guide",
      projectId: video.projectId,
      system: USER_FLOW_SYSTEM_PROMPT,
      prompt: buildUserFlowPrompt({
        projectName: (project as { name?: string })?.name ?? "",
        projectDescription: (project as { description?: string | null })?.description ?? null,
        title: video.title,
        description: video.description ?? null,
        pageUrl: video.pageUrl ?? null,
        durationSeconds: video.durationSeconds ?? null,
        transcript,
        // What was clicked, as the page named it, when it was recorded with a screenshot at each click.
        clicks: (await this.shots.findByVideo(video.id)).map((s) => ({ atMs: s.atMs, label: s.label })),
      }),
      schema: userFlowReplySchema,
      schemaName: "user_flow",
      jsonSchema: userFlowJsonSchema as unknown as Record<string, unknown>,
      maxOutputTokens: 6000,
      timeoutMs: 120_000,
      rejectionHints: [
        {
          includes: "no steps",
          message: "The AI couldn't find any steps in this transcript. Check that it describes what is done on screen, and try again.",
        },
      ],
    });

    const stored: StoredUserFlow = {
      ...finishUserFlow(result.data, { durationSeconds: video.durationSeconds ?? null }),
      generatedAt: new Date().toISOString(),
      model: result.model.slice(0, 100),
      transcriptHash: transcriptHash(transcript),
    };
    await this.videos.update(video.id, { userFlow: stored });

    ActivityService.Instance.log(actor, {
      action: "flow_video.user_flow_generated",
      summary: `Wrote a user flow for flow video "${video.title}"`,
      entityType: "flow_video",
      entityId: video.id,
      metadata: { projectId: video.projectId, steps: stored.steps.length, model: stored.model },
    });

    return { userFlow: view(stored, transcript), provider: result.provider, model: result.model, creditsCharged: result.creditsCharged };
  }

  // The flow as a person left it after editing: the whole flow, replaced. Saving
  // counts as having looked it over against the transcript as it is now, so the
  // "transcript changed" warning goes away.
  async update(actor: Actor, id: string, edit: UserFlowEdit): Promise<UserFlowView> {
    const video = await this.videoService.findManageable(actor, id, "edit the user flow of");
    const existing: StoredUserFlow | null = await this.videos.findUserFlow(video.id);
    if (!existing) throw new AppError("This video has no user flow to edit. Generate one first.", 404);

    // A step can't begin after the video ends (a few seconds of slack for the rounding of its length).
    const length: number | null = video.durationSeconds ?? null;
    if (length !== null && edit.steps.some((s) => s.at !== null && s.at > length + 5)) {
      throw new AppError(`A step's time is past the end of the video (${stamp(length)}).`, 422);
    }

    const transcript: string | null = await this.videos.findTranscript(video.id);
    const stored: StoredUserFlow = {
      ...existing,
      title: oneLine(edit.title),
      summary: edit.summary.trim(),
      before: edit.before.map(oneLine),
      steps: edit.steps.map((s) => ({ title: oneLine(s.title), detail: s.detail.trim(), expected: s.expected.trim(), at: s.at })),
      tips: edit.tips.map(oneLine),
      toCheck: edit.toCheck.map(oneLine),
      editedAt: new Date().toISOString(),
      transcriptHash: transcript ? transcriptHash(transcript) : existing.transcriptHash,
    };
    await this.videos.update(video.id, { userFlow: stored });

    ActivityService.Instance.log(actor, {
      action: "flow_video.user_flow_edited",
      summary: `Edited the user flow of flow video "${video.title}"`,
      entityType: "flow_video",
      entityId: video.id,
      metadata: { projectId: video.projectId, steps: stored.steps.length },
    });
    return view(stored, transcript);
  }

  // "Create testing guide": the flow's steps as a DRAFT testing guide in the video's
  // project, for a person to review and publish. Anyone who can add to the project
  // may (the guide service decides). No AI is involved, so nothing is charged.
  async toTestingGuide(actor: Actor, id: string): Promise<{ id: string; projectId: string; title: string; status: string }> {
    const video = await this.videos.findById(id);
    if (!video) throw new AppError("Video not found", 404);
    await this.projects.getProject(actor, video.projectId); // access check
    const flow: StoredUserFlow | null = await this.videos.findUserFlow(video.id);
    if (!flow) throw new AppError("This video has no user flow to make a guide from. Generate one first.", 404);

    const parsed = testGuideContentSchema.safeParse(userFlowToGuideContent(flow, video.title));
    if (!parsed.success) throw new AppError("This user flow can't be turned into a testing guide as it is. Check its steps and try again.", 422);

    const guide = await this.guides.create(actor, {
      projectId: video.projectId,
      title: flow.title,
      content: parsed.data,
      source: { tool: "flow-video", model: flow.model.slice(0, 100), files: [] },
    });

    ActivityService.Instance.log(actor, {
      action: "flow_video.guide_created",
      summary: `Made a testing guide from the user flow of flow video "${video.title}"`,
      entityType: "flow_video",
      entityId: video.id,
      metadata: { projectId: video.projectId, guideId: guide.id },
    });
    return { id: guide.id, projectId: guide.projectId, title: guide.title, status: guide.status };
  }

  async remove(actor: Actor, id: string): Promise<void> {
    const video = await this.videoService.findManageable(actor, id, "remove the user flow of");
    await this.videos.update(video.id, { userFlow: null });
    ActivityService.Instance.log(actor, {
      action: "flow_video.user_flow_cleared",
      summary: `Removed the user flow of flow video "${video.title}"`,
      entityType: "flow_video",
      entityId: video.id,
      metadata: { projectId: video.projectId },
    });
  }
}
