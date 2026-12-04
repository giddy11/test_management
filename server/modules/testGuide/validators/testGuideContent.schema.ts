// modules/testGuide/validators/testGuideContent.schema.ts
// The body of a testing guide — the contract between whatever writes a guide
// (the ServiceDesk4u VS Code extension's agent, or a person) and the app.
//
// Shape, top to bottom, mirroring a hand-written guide:
//   intro              — what this guide covers, in plain words
//   personas[]         — the accounts used ("Ngozi — community owner")
//   setup              — links, what must already exist, warnings, how to reset
//   sections[]         — "Step 3: One Contact in Full (15 minutes)"
//     checks[]         — "3.4 Change the stage" — the unit a tester ticks off
//       items[]        — one numbered line: an action and what should happen
//                        kind "pass"    ✅ this should work
//                        kind "blocked" 🚫 the app should stop you
//                        kind "info"    a plain instruction, nothing to verify
//   knownBehaviours[]  — things that look wrong but are not bugs
//   suspectedIssues[]  — likely bugs the writer noticed in the code
//   reportChecklist[]  — what to write down when something fails
//
// Section and check ids are optional on input: missing ones are filled in from
// position ("s3", "s3.4"), which keeps testers' ticks attached across a
// re-upload of the same structure. Ids must be unique within a guide.
import { z } from "zod";

const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => z.string().trim().max(max).optional();
const idString = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9._-]{1,64}$/, "Use letters, numbers, dots, dashes or underscores (max 64)");
// "where in the code this came from", e.g. server/modules/x/x.service.ts:42
const sourceRef = z.string().trim().max(300).optional();

export const GUIDE_ITEM_KINDS = ["pass", "blocked", "info"] as const;

const MAX_PERSONAS = 30;

// "Organiser", "organizer" and "event_organiser" style differences shouldn't
// make two personas look different: lower-case letters and digits only, with
// British -ise endings read as -ize.
function looseKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .replace(/is(e|ed|er|ers|es|ing|ation)$/, "iz$1");
}

// "event_organiser" -> "Event organiser"
function nameFromKey(key: string): string {
  const words = key.replace(/[-_.]+/g, " ").trim();
  return (words.charAt(0).toUpperCase() + words.slice(1)).slice(0, 120) || "Tester";
}

const personaSchema = z.object({
  key: idString,
  name: text(120),
  login: optionalText(200),
  // A test account's password. Filled in by the developer in the web app,
  // never by the AI.
  password: optionalText(200),
  role: optionalText(120),
  purpose: optionalText(500),
});

const itemSchema = z.object({
  action: text(2000),
  expected: optionalText(2000),
  kind: z.enum(GUIDE_ITEM_KINDS).default("pass"),
  sourceRef,
});

const checkSchema = z.object({
  id: idString.optional(),
  title: text(200),
  persona: idString.optional(), // a personas[].key
  context: optionalText(2000),
  items: z.array(itemSchema).min(1).max(60),
  sourceRefs: z.array(z.string().trim().max(300)).max(20).optional(),
});

export const guideSectionSchema = z.object({
  id: idString.optional(),
  title: text(200),
  estimatedMinutes: z.number().int().min(1).max(600).optional(),
  intro: optionalText(2000),
  checks: z.array(checkSchema).min(1).max(40),
});

const linkSchema = z.object({ label: text(200), url: text(500) });

// Everything in a guide except its sections.
const guideFrameFields = {
  intro: optionalText(4000),
  personas: z.array(personaSchema).max(MAX_PERSONAS).default([]),
  setup: z
    .object({
      links: z.array(linkSchema).max(30).default([]),
      preconditions: z.array(text(1000)).max(50).default([]),
      warnings: z.array(text(1000)).max(20).default([]),
      resetInstructions: optionalText(1000),
    })
    .default({}),
  knownBehaviours: z.array(text(1000)).max(50).default([]),
  suspectedIssues: z
    .array(z.object({ title: text(200), detail: text(2000), sourceRef }))
    .max(30)
    .default([]),
  reportChecklist: z.array(text(300)).max(10).default([]),
};

// What the guide agent writes first: the title and everything but the
// sections, which it then writes one at a time (guideSectionSchema).
export const guideOverviewSchema = z.object({
  title: text(200),
  feature: optionalText(200),
  ...guideFrameFields,
});

export const testGuideContentSchema = z
  .object({
    ...guideFrameFields,
    sections: z.array(guideSectionSchema).min(1).max(40),
  })
  .transform((c, ctx) => {
    // Fill missing ids from position, then insist every id is unique.
    const seen = new Set<string>();
    const claim = (id: string, path: (string | number)[]) => {
      if (seen.has(id)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Duplicate id "${id}"`, path });
      seen.add(id);
    };
    const sections = c.sections.map((s, si) => {
      const sectionId = s.id ?? `s${si + 1}`;
      claim(sectionId, ["sections", si, "id"]);
      const checks = s.checks.map((ch, ci) => {
        const checkId = ch.id ?? `${sectionId}.${ci + 1}`;
        claim(checkId, ["sections", si, "checks", ci, "id"]);
        return { ...ch, id: checkId };
      });
      return { ...s, id: sectionId, checks };
    });

    // A check's persona is a label for who does it, so a mismatch (the AI
    // wrote "organiser" in the checks and "organizer" in the personas) must not
    // throw a whole guide away. A key that matches a persona loosely is mapped
    // to it; one that matches nothing becomes a new persona, which shows up in
    // "Test accounts" with no login for the developer to fill in or merge.
    const personas = [...c.personas];
    const byLoose = new Map<string, string>();
    const known = (p: { key: string; name: string }) => {
      for (const text of [p.key, p.name]) if (!byLoose.has(looseKey(text))) byLoose.set(looseKey(text), p.key);
    };
    personas.forEach(known);
    const resolvePersona = (key: string): string | undefined => {
      if (personas.some((p) => p.key === key)) return key;
      const hit = byLoose.get(looseKey(key));
      if (hit) return hit;
      if (personas.length >= MAX_PERSONAS) return undefined;
      const fresh = { key, name: nameFromKey(key) };
      personas.push(fresh);
      known(fresh);
      return key;
    };
    const resolved = sections.map((s) => ({
      ...s,
      checks: s.checks.map((ch) => (ch.persona ? { ...ch, persona: resolvePersona(ch.persona) } : ch)),
    }));
    return { ...c, personas, sections: resolved };
  });

export type TestGuideContent = z.output<typeof testGuideContentSchema>;

// Where a generated guide came from — shown to the reviewer, never trusted for access.
export const testGuideSourceSchema = z.object({
  tool: text(40), // e.g. "vscode-extension"
  toolVersion: optionalText(40),
  model: optionalText(100),
  repository: optionalText(300),
  branch: optionalText(200),
  commitHash: optionalText(64),
  prompt: optionalText(4000),
  files: z.array(z.string().trim().max(300)).max(500).default([]),
});

export type TestGuideSource = z.output<typeof testGuideSourceSchema>;

export function countChecks(content: TestGuideContent): number {
  return content.sections.reduce((n, s) => n + s.checks.length, 0);
}

export function checkIds(content: TestGuideContent): Set<string> {
  return new Set(content.sections.flatMap((s) => s.checks.map((c) => c.id)));
}
