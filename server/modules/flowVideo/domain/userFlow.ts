// modules/flowVideo/domain/userFlow.ts
// "Generate user flow" on a flow video (feature: flow_video_guide). The presenter
// talks while they record; the browser writes that down as a transcript (see the
// AddFlowVideoTranscript migration). This turns it into what a newcomer needs: a
// title, a summary and short ordered steps, with each step's moment in the video.
//
// The transcript is speech recognition, so it is full of filler, false starts and
// words that sound right but aren't ("lookout host" for "localhost"). The model
// cleans that up, but is told never to make up a button, field or result the
// presenter didn't mention, and to LIST what it had to guess, so the person can
// check it. Nothing the model writes is trusted blindly: every field is clamped
// to a length here, and a step's time is dropped if it falls outside the video.
import { createHash } from "crypto";
import { z } from "zod";
import { fit, looseList, looseText } from "../../ai/domain/lenient";
import { inert, joinSections, section } from "../../ai/domain/prompt";
import { UNTRUSTED_RULE } from "../../ai/domain/draftContext";

export const MAX = { title: 200, summary: 600, step: 120, detail: 600, expected: 400, item: 300, steps: 40, list: 8 };

// "1:05" or "1:02:03" → seconds; a plain number or numeric string passes through.
function toSeconds(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const text = value.trim().replace(/^\[|\]$/g, "");
  if (/^\d{1,3}(?::\d{2}){1,2}$/.test(text)) return text.split(":").reduce((total, part) => total * 60 + Number(part), 0);
  const n = Number(text);
  return text !== "" && Number.isFinite(n) ? n : null;
}

// 65 → "1:05", 3725 → "1:02:05": how a moment in the video is written.
export function stamp(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${rest}` : `${m}:${rest}`;
}

// -1, a missing value or nonsense all mean "no time".
const secondsField = z.preprocess((v) => {
  const n = toSeconds(v);
  return n !== null && n >= 0 && n <= 86_400 ? Math.round(n) : null;
}, z.number().int().nullable());

const nonEmpty = (what: string) => looseText.refine((s) => s.trim().length > 0, `${what} was empty`);

const stepSchema = z.object({
  title: nonEmpty("a step's title"),
  detail: looseText,
  expected: looseText,
  at: secondsField,
});

export const userFlowReplySchema = z.object({
  title: nonEmpty("the title"),
  summary: looseText,
  before: looseList(looseText),
  steps: looseList(stepSchema).refine((steps) => steps.length > 0, "there were no steps"),
  tips: looseList(looseText),
  toCheck: looseList(looseText),
});
export type UserFlowReply = z.infer<typeof userFlowReplySchema>;

const str = (description: string) => ({ type: "string", description });
const list = (description: string) => ({ type: "array", maxItems: MAX.list, description, items: { type: "string" } });

export const userFlowJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["title", "summary", "before", "steps", "tips", "toCheck"],
  properties: {
    title: str('"How to ..." naming what this flow achieves, e.g. "How to create a project".'),
    summary: str("One or two sentences: what the flow achieves."),
    before: list("What must be true before starting, ONLY if the presenter said so. Usually empty."),
    steps: {
      type: "array",
      maxItems: MAX.steps,
      description: "The steps, in the order the presenter did them. One action each.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "detail", "expected", "at"],
        properties: {
          title: str('A short instruction in the imperative, e.g. "Open the Projects tab".'),
          detail: str("What to do, in plain words: the fields to fill in, what to choose. Empty if the title says it all."),
          expected: str("What should be on screen afterwards, ONLY if the presenter said so or the step makes it obvious. Otherwise an empty string."),
          at: { type: "number", description: "The second in the video when the presenter begins this step, from the [m:ss] times (1:05 is 65). -1 if the transcript has no times." },
        },
      },
    },
    tips: list("Warnings or advice the presenter gave. Empty if they gave none."),
    toCheck: list('Words you corrected ("Read \\"lookout host\\" as \\"localhost\\"") and anything you could not tell or that a newcomer would need but the presenter never said. Short. Empty if nothing.'),
  },
} as const;

export const USER_FLOW_SYSTEM_PROMPT = `You turn the spoken walkthrough of a screen recording into a clear written user flow: the steps someone follows, in order, to do one thing in a web app.

You get the transcript of what the presenter said while they recorded their screen, with the video's title and description as background. The transcript was written automatically by speech recognition, so expect:
- filler, false starts, repeated words and asides ("okay so", "let's wait for it to load", "thank you");
- words that sound like the right word but are wrong ("lookout host" for "localhost", "Great project" for "Create project");
- no punctuation, and sentences cut across lines at odd places.
Each line starts with the time it was said, like [1:05].

You may also get the clicks the presenter made, in a <clicks> list. The browser wrote them down as they pressed, with the time and the name of what they clicked, read from the page itself (Click “Create project”, Tick “Remember me”, Click the “Email” field). Those names are exact, so:
- use them to settle a misheard word: a click on “Create project” near "great project" tells you which it was, and the name goes in quotes as written;
- use their times to order the steps and to fill in "at" when the transcript's times are missing or vague;
- they record only clicks: what was typed, chosen with the keyboard or scrolled to is not in them, so keep what the presenter said about it;
- a click the presenter never talked about is a step only if it plainly belongs to the flow (it opens the form they then fill in); leave out incidental ones (closing a banner, clicking away). Never invent a result or a field from a click alone.

Refine it:
- Work out what the presenter did, in order, from what they said. Use the title, the description and the rest of the transcript to understand a garbled word.
- One action per step: a short title in the imperative ("Open the Projects tab") and, in detail, what to do in plain words, including the fields to fill in and what to choose. Merge lines that describe one action. Split a sentence that describes several ("go to the project tab then you see new project click this button" is two steps).
- Keep the presenter's order. Leave out filler and asides. Keep a wait if it matters ("Wait for the page to load").
- "expected" is what should be on screen afterwards, ONLY when the presenter said so or the step makes it plain (a form opens). Otherwise leave it empty.
- NEVER invent. Don't add buttons, fields, menus, screens, accounts or results the presenter didn't mention, and don't add steps to make the flow feel complete. Put a name in double quotes only when the presenter said it clearly.
- When you fix a word you think was misheard, say so in "toCheck", e.g. Read "lookout host" as "localhost". When you can't tell what was meant, keep the step neutral and list it there too. Also list what a newcomer would need that the presenter never said (the address to open, a login). Being honest about a gap is better than a confident wrong step. Keep the list short; leave it empty if there is nothing.
- "before": what must be true before starting, only if the presenter said so. Empty is normal.
- "tips": warnings or advice the presenter gave. Empty if none.
- "at": the second in the video when the presenter begins that step, from the [m:ss] times ([1:05] is 65). Use -1 if the transcript has no times.
- Title: "How to ..." naming what the flow achieves. Summary: one or two sentences.
- Write in the language the transcript is in. Plain words, no jargon.

${UNTRUSTED_RULE(["transcript", "clicks", "video", "project"])}`;

// A click recorded while the video was made (the extension's click screenshots).
export interface PromptClick {
  atMs: number;
  label: string;
}

export interface UserFlowPromptInput {
  projectName: string;
  projectDescription: string | null;
  title: string;
  description: string | null;
  pageUrl: string | null;
  durationSeconds: number | null;
  transcript: string;
  // The clicks recorded beside the video, when it was made with a screenshot at each.
  clicks?: PromptClick[];
}

// "[0:07] Click “Checkout”", one a line, in the order they happened.
export function clicksText(clicks: PromptClick[]): string {
  return clicks
    .filter((c) => c.label.trim())
    .map((c) => `[${stamp(c.atMs / 1000)}] ${inert(fit(c.label.replace(/\s+/g, " ").trim(), 160))}`)
    .join("\n");
}

// What is NOT sent: who recorded it, who it is shared with, links to tickets, the
// video file itself, the screenshots, or the addresses of the pages that were clicked.
// The clicks' names are sent: they are words from the page, like the transcript.
export function buildUserFlowPrompt(input: UserFlowPromptInput): string {
  return joinSections(
    section(
      "project",
      [`Name: ${inert(input.projectName)}`, input.projectDescription?.trim() ? `About it: ${inert(fit(input.projectDescription, 1500))}` : ""].filter(Boolean).join("\n")
    ),
    section(
      "video",
      [
        `Title: ${inert(input.title)}`,
        input.description?.trim() ? `Description: ${inert(fit(input.description, 2000))}` : "",
        input.pageUrl?.trim() ? `Starts on: ${inert(input.pageUrl)}` : "",
        input.durationSeconds !== null ? `Length: ${input.durationSeconds} seconds` : "",
      ]
        .filter(Boolean)
        .join("\n")
    ),
    section("transcript", inert(input.transcript)),
    section("clicks", clicksText(input.clicks ?? [])),
    "Write the user flow as the JSON object."
  );
}

// ── What is stored and shown ───────────────────────────────────────────────────

export interface UserFlowStep {
  title: string;
  detail: string;
  expected: string;
  // Seconds into the video where it begins; null when unknown.
  at: number | null;
}

export interface UserFlow {
  title: string;
  summary: string;
  before: string[];
  steps: UserFlowStep[];
  tips: string[];
  toCheck: string[];
}

export interface StoredUserFlow extends UserFlow {
  generatedAt: string;
  model: string;
  // A fingerprint of the transcript it was written from, to tell when that changed.
  transcriptHash: string;
  // When a person last edited it by hand (absent: it is as the AI wrote it).
  editedAt?: string;
}

// What someone with a share link may read: the flow itself. Not the notes for the
// team (what the AI had to guess), not which model wrote it, not the fingerprint.
export interface PublicUserFlow {
  title: string;
  summary: string;
  before: string[];
  steps: UserFlowStep[];
  tips: string[];
  generatedAt: string;
  edited: boolean;
}

export function toPublicUserFlow(flow: StoredUserFlow | null | undefined): PublicUserFlow | null {
  if (!flow) return null;
  return {
    title: flow.title,
    summary: flow.summary,
    before: flow.before,
    steps: flow.steps,
    tips: flow.tips,
    generatedAt: flow.generatedAt,
    edited: Boolean(flow.editedAt),
  };
}

// What a person may type when they edit a flow by hand (validated in the route).
export type UserFlowEdit = UserFlow;

export const transcriptHash = (transcript: string): string => createHash("sha256").update(transcript.trim()).digest("hex").slice(0, 16);

const tidyList = (items: string[], max: number) =>
  items
    .map((s) => fit(s.replace(/\s+/g, " ").trim(), max))
    .filter(Boolean)
    .slice(0, MAX.list);

// The model's reply, cut to length and checked against the video it describes.
export function finishUserFlow(reply: UserFlowReply, video: { durationSeconds: number | null }): UserFlow {
  // A step can't begin after the video ends (a few seconds of slack for the rounding of its length).
  const last = video.durationSeconds !== null ? video.durationSeconds + 5 : null;
  return {
    title: fit(reply.title.replace(/\s+/g, " "), MAX.title),
    summary: fit(reply.summary.trim(), MAX.summary),
    before: tidyList(reply.before, MAX.item),
    steps: reply.steps.slice(0, MAX.steps).map((s) => ({
      title: fit(s.title.replace(/\s+/g, " ").trim(), MAX.step),
      detail: fit(s.detail.trim(), MAX.detail),
      expected: fit(s.expected.trim(), MAX.expected),
      at: s.at !== null && (last === null || s.at <= last) ? s.at : null,
    })),
    tips: tidyList(reply.tips, MAX.item),
    toCheck: tidyList(reply.toCheck, MAX.item),
  };
}
