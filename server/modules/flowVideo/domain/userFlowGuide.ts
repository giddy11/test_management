// modules/flowVideo/domain/userFlowGuide.ts
// "Create testing guide" on a user flow: the flow's steps become a testing guide a
// tester can follow and tick off, saved as a DRAFT for a person to review before it
// is published. No AI is involved: the flow is already refined, so this is a
// straight mapping onto the guide's shape (see testGuideContent.schema.ts):
//
//   flow title         → the guide's title
//   flow summary       → the intro
//   before you start   → set up: what must exist first
//   tips               → set up: warnings
//   steps              → ONE section with ONE check, a line for each step:
//                          a step that says what you should see → a "pass" line
//                          (action + expected result), any other → an "info" line
//   to check           → the end of the intro, for the reviewer: what the AI guessed
//
// Where each line came from in the video ("Flow video: Create Project, 0:12") is
// kept in the line's source reference, so the reviewer can find the moment.
import { stamp, type StoredUserFlow } from "./userFlow";

// The limits of a guide's fields (testGuideContent.schema.ts); the flow's own are tighter.
const ACTION_MAX = 2000;
const SOURCE_REF_MAX = 300;

const clip = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);

export function userFlowToGuideContent(flow: StoredUserFlow, videoTitle: string) {
  const intro = [
    flow.summary,
    `Written from the flow video "${videoTitle}".`,
    flow.toCheck.length ? `Before you rely on it, check:\n${flow.toCheck.map((item) => `- ${item}`).join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  return {
    intro: clip(intro, 4000),
    setup: {
      preconditions: flow.before.map((item) => clip(item, 1000)),
      warnings: flow.tips.map((item) => clip(item, 1000)),
    },
    sections: [
      {
        title: clip(flow.title, 200),
        checks: [
          {
            title: clip(flow.title, 200),
            items: flow.steps.map((step) => ({
              action: clip(step.detail ? `${step.title}. ${step.detail}` : step.title, ACTION_MAX),
              ...(step.expected ? { expected: clip(step.expected, ACTION_MAX) } : {}),
              kind: step.expected ? ("pass" as const) : ("info" as const),
              ...(step.at !== null ? { sourceRef: clip(`Flow video "${videoTitle}", ${stamp(step.at)}`, SOURCE_REF_MAX) } : {}),
            })),
          },
        ],
      },
    ],
  };
}
