// src/bugs/modes.ts
// What the bug agent is offered for now: Investigate and Apply fix, and neither
// runs tests. Test runs were the slow part of a run, so for now the agent reads
// and reasons, proposes a change, and the developer reviews it as a diff and
// runs their own tests afterwards.
//
// The other modes (Run bug test, Regression test, Verify fix, Set up tests, Run
// all bug tests) are still in the code, switched off here. To bring them back,
// add them to ENABLED_MODES and set TESTS_ENABLED to true.
import type { BugAgentMode } from "../api/servicedesk4uClient";

export const ENABLED_MODES: readonly BugAgentMode[] = ["investigate", "fix"];

// false: no test runner is detected or offered to the agent, so it never runs
// a test, and the consent text doesn't mention running them.
export const TESTS_ENABLED = false;

export const isEnabledMode = (mode: BugAgentMode): boolean => ENABLED_MODES.includes(mode);
