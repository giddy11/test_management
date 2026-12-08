// components/browserLog/explanationCache.ts — AI explanations given while the
// page is open, so switching between requests or errors doesn't lose an answer,
// and the agent prompt (AgentPromptMenu) can include one given earlier.
import type { BrowserLog, ConsoleGroup, LogRequest } from "@/lib/browserLog"
import type { FailureExplanation } from "@/types/ai.types"

export const answers = new WeakMap<LogRequest, FailureExplanation>()
export const errorAnswers = new WeakMap<BrowserLog, Map<string, FailureExplanation>>()

/** The AI explanation of a request, if one was asked for while the page is open. */
export const requestExplanation = (r: LogRequest) => answers.get(r)
/** The AI explanation of a console error, if one was asked for while the page is open. */
export const consoleExplanation = (log: BrowserLog, g: ConsoleGroup) => errorAnswers.get(log)?.get(g.key)
