// modules/flowVideo/domain/transcriptClean.ts
// "Clean up with AI" on a flow video's transcript (feature: flow_video_guide).
//
// A transcript is what speech recognition heard: "[0:09] to carry out quality traits
// on items so from the manufacturing app you go to quality and Trace". It is kept as it
// was heard (people may want the exact words, and the user flow is written from it); this
// is the optional step that tidies it up: filler, stutters and false starts out,
// punctuation in, a word the recogniser got wrong put right when the context makes the
// right word clear.
//
// The model answers line by line, with the number each line was given, and this file
// builds the transcript back from its own copy of the times. So the model can't move a
// line in the video, merge or split lines, or lose the times that let a viewer jump to
// a line; and a line it leaves out, or answers with something much longer than it was
// (it added things), is kept as it was said.
import { z } from "zod";
import { fit, looseList, looseText } from "../../ai/domain/lenient";
import { inert, joinSections, section } from "../../ai/domain/prompt";
import { UNTRUSTED_RULE } from "../../ai/domain/draftContext";

// The most that is cleaned in one go: about 20 minutes of talking. Longer is refused
// rather than cut, so a transcript is never half cleaned without saying so.
export const CLEAN_MAX_CHARS = 30_000;
export const CLEAN_JSON_SCHEMA_NAME = "clean_transcript";
export const MAX_NOTES = 8;
const MAX_NOTE = 300;

export interface RawLine {
  // "[1:05]", exactly as written; null for a line that has no time (pasted in).
  stamp: string | null;
  text: string;
}

// "[1:05] words" or "[1:02:03] words"; anything else is a line without a time.
const LINE = /^\s*(\[\d{1,3}(?::\d{2}){1,2}\])\s*(.*)$/;

// The lines of a transcript that have words in them.
export function parseLines(transcript: string): RawLine[] {
  const lines: RawLine[] = [];
  for (const raw of transcript.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const m = LINE.exec(raw);
    const line: RawLine = m ? { stamp: m[1]!, text: m[2]!.trim() } : { stamp: null, text: raw.trim() };
    if (line.text) lines.push(line);
  }
  return lines;
}

// ── What the model is asked, and what it may answer ───────────────────────────

const lineSchema = z.object({
  // 1, 2, 3…: the line it answers.
  n: z.preprocess((v) => (typeof v === "string" ? Number(v.trim()) : v), z.number().int()),
  text: looseText,
});

export const cleanReplySchema = z.object({
  lines: looseList(lineSchema),
  notes: looseList(looseText),
});
export type CleanReply = z.infer<typeof cleanReplySchema>;

export const cleanJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["lines", "notes"],
  properties: {
    lines: {
      type: "array",
      description: "One entry for every line you were given, in the same order, with the same number.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["n", "text"],
        properties: {
          n: { type: "integer", description: "The number of the line this answers." },
          text: { type: "string", description: "The line, cleaned. An empty string when nothing but filler was said." },
        },
      },
    },
    notes: {
      type: "array",
      maxItems: MAX_NOTES,
      description: 'For the person checking it: words you corrected ("Read \\"guarantine\\" as \\"quarantine\\"") and lines you could not make sense of. Short. Empty if nothing.',
      items: { type: "string" },
    },
  },
} as const;

export const CLEAN_SYSTEM_PROMPT = `You clean up the transcript of a screen recording: the words a presenter said while showing how to do something in a web app.

The transcript was written automatically by speech recognition, so expect:
- filler and sounds ("um", "uh", "er", "you know", "okay so", "so so"), repeated words, stutters and false starts;
- words that sound like the right word but are wrong ("lookout host" for "localhost", "guarantine" for "quarantine");
- no punctuation and no capital letters.
Each line starts with a number, then the time it was said, like "3. [1:05] words".

Give back every line, cleaned, with the number it had:
- Remove filler, sounds, repeated words, stutters and false starts. Keep what the presenter actually said, in their own words and in the first person ("I click ..."). Don't summarise, don't turn it into instructions, don't make it formal.
- Add punctuation and capital letters, and fix the grammar only as far as the sentence needs to read well.
- Fix a misheard word ONLY when the project, the video's title and description, or the rest of the transcript make the right word clear. Put each such fix in "notes".
- If a line is too garbled to understand, keep its words as they are (with the filler taken out) and say so in "notes". Never guess.
- NEVER add anything the presenter didn't say: no names, buttons, fields, steps or results. Never move words from one line to another, and never merge or split lines: a sentence that runs over two lines stays over two lines, each line reading as well as it can on its own.
- A line that is only filler, or a sign-off with nothing else in it ("thank you", "okay"), gets an empty "text". It is dropped.
- Write in the language the transcript is in.
- "notes": short notes for the person checking the result: a corrected word (Read “guarantine” as “quarantine”) or a line that could not be understood ([1:11] unclear, left as said). Start with the line's time when it has one. At most ${MAX_NOTES}; empty if there is nothing.

${UNTRUSTED_RULE(["transcript", "video", "project"])}`;

export interface CleanPromptInput {
  projectName: string;
  projectDescription: string | null;
  title: string | null;
  description: string | null;
  lines: RawLine[];
}

// What is NOT sent: who recorded it, the video, its links, the screenshots.
export function buildCleanPrompt(input: CleanPromptInput): string {
  return joinSections(
    section(
      "project",
      [`Name: ${inert(input.projectName)}`, input.projectDescription?.trim() ? `About it: ${inert(fit(input.projectDescription, 1500))}` : ""].filter(Boolean).join("\n")
    ),
    section(
      "video",
      [input.title?.trim() ? `Title: ${inert(fit(input.title, 200))}` : "", input.description?.trim() ? `Description: ${inert(fit(input.description, 2000))}` : ""]
        .filter(Boolean)
        .join("\n")
    ),
    section("transcript", input.lines.map((l, i) => `${i + 1}. ${inert(l.stamp ? `${l.stamp} ${l.text}` : l.text)}`).join("\n")),
    "Give back every line, cleaned, as the JSON object."
  );
}

// ── The result ────────────────────────────────────────────────────────────────

export interface CleanedTranscript {
  // The whole transcript again, "[m:ss] words" a line.
  transcript: string;
  notes: string[];
  // Lines whose words were changed, lines left out because they were only filler, and
  // lines kept as they were said (the model left them out, or answered with far more
  // words than it was given).
  changed: number;
  dropped: number;
  kept: number;
}

const tidy = (text: string) => text.replace(/\s+/g, " ").trim();
// The time is put back from our own copy; one the model repeated in its text is dropped.
const withoutStamp = (text: string) => text.replace(/^\[\d{1,3}(?::\d{1,2}){1,2}\]\s*/, "");
// Cleaning takes words away. A little more is punctuation; much more is invention.
const grewTooMuch = (before: string, after: string) => after.length > Math.ceil(before.length * 1.3) + 20;

// The model's answer put back together with the times the lines had. null when the
// answer doesn't cover the transcript (under half of its lines): not worth showing.
export function finishClean(lines: RawLine[], reply: CleanReply): CleanedTranscript | null {
  const answers = new Map<number, string>();
  for (const { n, text } of reply.lines) if (!answers.has(n)) answers.set(n, tidy(withoutStamp(tidy(text))));
  const answered = lines.filter((_, i) => answers.has(i + 1)).length;
  if (answered * 2 < lines.length) return null;

  let changed = 0;
  let dropped = 0;
  let kept = 0;
  const out: string[] = [];
  lines.forEach((line, i) => {
    const answer = answers.get(i + 1);
    const before = tidy(line.text);
    let text: string;
    if (answer === undefined || grewTooMuch(before, answer)) {
      kept++;
      text = before;
    } else if (!answer) {
      dropped++;
      return;
    } else {
      if (answer !== before) changed++;
      text = answer;
    }
    out.push(line.stamp ? `${line.stamp} ${text}` : text);
  });

  return {
    transcript: out.join("\n"),
    notes: reply.notes
      .map((n) => fit(tidy(n), MAX_NOTE))
      .filter(Boolean)
      .slice(0, MAX_NOTES),
    changed,
    dropped,
    kept,
  };
}
