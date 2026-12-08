// components/browserLog/ConsoleErrors.test.tsx — the AI error detective
// (FR-20261208-409) in the web app's log inspector: similar console errors
// grouped with a count, "Explain" on one, and the agent prompt it copies.
import { act, fireEvent, render, screen, within } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { errorAgentPrompt } from "@/lib/agentPrompt"
import { errorExplainContext, errorSignature, groupConsole, headline, parseBrowserLog, stackFrames, type LogConsole } from "@/lib/browserLog"
import type { ErrorExplainPayload, FailureExplanation } from "@/types/ai.types"
import BrowserLogDialog from "./BrowserLogDialog"

const state = vi.hoisted(() => ({
  mutate: vi.fn(),
  copied: [] as { text: string; what: string }[],
  logText: "",
  available: true,
}))

vi.mock("@/hooks/useAi", () => ({
  useAiStatus: () => ({ data: { available: state.available } }),
  useExplainFailure: () => ({ mutate: vi.fn(), isPending: false }),
  useExplainError: () => ({ mutate: state.mutate, isPending: false }),
}))
vi.mock("@/hooks/useBugComments", () => ({ useAddBugComment: () => ({ mutate: vi.fn(), isPending: false }) }))
vi.mock("./actions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./actions")>()),
  copyText: (text: string, what: string) => state.copied.push({ text, what }),
}))
vi.mock("@/transport/http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/transport/http")>()),
  fetchBytes: async () => new TextEncoder().encode(state.logText),
}))

const STACK = [
  "    at UserList (http://localhost:5173/src/components/UserList.tsx?t=1712:12:23)",
  "    at renderWithHooks (http://localhost:5173/node_modules/.vite/deps/react-dom.js?v=9a1:11548:26)",
]
const MAP_ERROR = `TypeError: Cannot read properties of undefined (reading 'map')\n${STACK.join("\n")}`

// The same error five times, another one twice, a warning, a failed request just before.
const LOG = [
  "ServiceDesk4u browser log",
  "Page: https://app.test/users",
  "Title: Users",
  "Captured: 2026-12-08T10:00:30.000Z",
  "Browser: Chrome 131",
  "",
  "== Console errors and warnings (8) ==",
  ...[1, 2, 3, 4, 5].flatMap((s) => [`[10:00:0${s}.000] EXCEPTION TypeError: Cannot read properties of undefined (reading 'map')`, ...STACK]),
  "[10:00:06.000] ERROR     Failed to load user 8f3a2b1c-1111-4222-8333-444455556666",
  "[10:00:07.000] ERROR     Failed to load user 0a9b8c7d-aaaa-4bbb-8ccc-ddddeeeeffff",
  "[10:00:08.000] WARN      Each child in a list should have a unique \"key\" prop.",
  "",
  "== Requests (2) ==",
  "[10:00:00.500]   GET    200 https://app.test/api/v1/me  (40 ms)",
  "[10:00:00.900] ✗ GET    500 https://app.test/api/v1/users  (120 ms)",
  '             ↳ {"error":"boom"}',
  "",
  "== What the tester did (1) ==",
  "[10:00:00.100] Click Users",
  "",
].join("\n")

const explanation: FailureExplanation = {
  summary: ".map() is called on a value that is undefined.",
  likelyCause: "GET /api/v1/users failed with 500, so the users list never arrived.",
  side: "frontend",
  confidence: "medium",
  evidence: ["GET /api/v1/users → 500 just before"],
  whereToLook: ["/src/components/UserList.tsx:12, where users.map runs"],
  suggestedFix: "Handle the loading and error states before mapping.",
  howToConfirm: ["Log users just before line 12"],
  regressionTest: "",
  provider: "anthropic",
  model: "claude-opus-5-5",
  creditsCharged: 2,
} as FailureExplanation

const at = (t: number, message: string, level = "error"): LogConsole => ({ t, level, message })

describe("stack frames", () => {
  it("reads V8, Firefox and an uncaught error's location, without host or query", () => {
    expect(stackFrames(MAP_ERROR)).toEqual([
      { fn: "UserList", file: "/src/components/UserList.tsx", line: 12, col: 23 },
      { fn: "renderWithHooks", file: "/node_modules/.vite/deps/react-dom.js", line: 11548, col: 26 },
    ])
    expect(stackFrames("load@https://cdn.test/assets/index-3f2a.js:1:2034")).toEqual([{ fn: "load", file: "/assets/index-3f2a.js", line: 1, col: 2034 }])
    expect(stackFrames("TypeError: x is not a function (https://app.test/static/app.js:3:9)")).toEqual([{ file: "/static/app.js", line: 3, col: 9 }])
    expect(stackFrames("TypeError: x at load (https://app.test/static/app.js:3:9)")[0]).toMatchObject({ fn: "load", file: "/static/app.js" })
    expect(stackFrames("Failed at step 3")).toEqual([])
  })

  it("takes a frame or location off the headline", () => {
    expect(headline("TypeError: x at load (https://app.test/static/app.js:3:9)")).toBe("TypeError: x")
    expect(headline(MAP_ERROR)).toBe("TypeError: Cannot read properties of undefined (reading 'map')")
  })
})

describe("grouping similar errors", () => {
  it("puts the same error five times into one group of 5", () => {
    const groups = groupConsole([1, 2, 3, 4, 5].map((s) => at(s * 1000, MAP_ERROR, "exception")))
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ count: 5, level: "exception" })
    expect(groups[0]!.first.t).toBe(1000)
    expect(groups[0]!.last.t).toBe(5000)
  })

  it("ignores ids and numbers in the message", () => {
    expect(errorSignature(at(1, "Failed to load user 8f3a2b1c-1111-4222-8333-444455556666"))).toBe(errorSignature(at(2, "Failed to load user 0a9b8c7d-aaaa-4bbb-8ccc-ddddeeeeffff")))
    expect(errorSignature(at(1, "Request 4021 took 812 ms"))).toBe(errorSignature(at(2, "Request 77 took 9 ms")))
    expect(errorSignature(at(1, "Chunk deadbeef42 failed"))).toBe(errorSignature(at(2, "Chunk 0123abcd99 failed")))
  })

  it("keeps different messages, levels and top frames apart", () => {
    const other = MAP_ERROR.replace("UserList.tsx?t=1712:12:23", "OrderList.tsx:40:7")
    const groups = groupConsole([
      at(1, MAP_ERROR),
      at(2, MAP_ERROR.replace("'map'", "'filter'")),
      at(3, MAP_ERROR, "warn"),
      at(4, other),
    ])
    expect(groups).toHaveLength(4)
    expect(groups.every((g) => g.count === 1)).toBe(true)
  })
})

describe("what Explain sends", () => {
  it("sends the error, its count, the request that likely caused it and what came before", () => {
    const log = parseBrowserLog(LOG)!
    const [group] = groupConsole(log.console)
    const context = errorExplainContext(log, group!)
    expect(context.error).toMatchObject({ level: "exception", count: 5 })
    expect(context.error.message).toContain("at UserList (http://localhost:5173/src/components/UserList.tsx?t=1712:12:23)")
    expect(context.likelyRequest).toMatch(/^GET \/api\/v1\/users → 500/)
    expect(context.otherRequests).toEqual(["before: GET /api/v1/me → 200 (40 ms)"])
    expect(context.steps).toEqual(["Click Users"])
  })
})

describe("the agent prompt", () => {
  it("is a bug-fix prompt with the error, the stack, the context and the explanation", () => {
    const log = parseBrowserLog(LOG)!
    const [group] = groupConsole(log.console)
    const prompt = errorAgentPrompt(log, group!, explanation)
    expect(prompt).toMatch(/^# Fix bug: TypeError: Cannot read properties of undefined \(reading 'map'\)/)
    expect(prompt).toContain("Start in `/src/components/UserList.tsx:12`.")
    expect(prompt).toContain("Happened: 5 times")
    expect(prompt).toContain(MAP_ERROR)
    expect(prompt).toContain("1. `UserList` in `/src/components/UserList.tsx:12:23`")
    expect(prompt).toContain("### The request that most likely caused it\nGET /api/v1/users → 500")
    expect(prompt).toContain("1. Click Users")
    expect(prompt).toContain("- Problem: .map() is called on a value that is undefined.")
    expect(prompt).toContain("- Suggested fix: Handle the loading and error states before mapping.")
    expect(prompt).toMatch(/## Instructions[\s\S]*regression test[\s\S]*## Deliverables/)
  })

  it("works for an error with no stack and no explanation", () => {
    const log = parseBrowserLog(LOG)!
    const group = groupConsole(log.console).find((g) => g.first.message.startsWith("Failed to load user"))!
    const prompt = errorAgentPrompt(log, group, null)
    expect(prompt).toContain("The browser gave no stack frames for this error.")
    expect(prompt).not.toContain("AI explanation")
    expect(prompt).not.toContain("Start in")
  })
})

describe("the inspector's Console tab", () => {
  beforeEach(() => {
    state.mutate.mockReset()
    state.copied = []
    state.logText = LOG
    state.available = true
  })

  async function openConsole() {
    render(<BrowserLogDialog source={{ apiPath: "/api/v1/attachments/1/download" }} title="browser-log.txt" origin={{ projectId: "project-1", bugId: "bug-1" }} onOpenChange={() => undefined} />)
    fireEvent.mouseDown(await screen.findByRole("tab", { name: /Console/ }), { button: 0 })
    return (await screen.findByText("×5")).closest("li") as HTMLElement
  }

  it("shows the same error once with a ×5 count", async () => {
    const row = await openConsole()
    expect(screen.getAllByText("×5")).toHaveLength(1)
    expect(within(row).getByText(/reading 'map'/)).toBeTruthy()
    // Five map errors, two "Failed to load user" (ids differ), one warning: three rows.
    expect(document.querySelectorAll('[data-cy="console-row"]')).toHaveLength(3)
    expect(screen.getByText("×2")).toBeTruthy()
  })

  it("explains an error on demand: problem, likely cause, where to investigate and a fix", async () => {
    state.mutate.mockImplementation((_payload: ErrorExplainPayload, opts: { onSuccess: (data: FailureExplanation) => void }) => opts.onSuccess(explanation))
    const row = await openConsole()
    expect(state.mutate).not.toHaveBeenCalled()

    await act(async () => fireEvent.click(within(row).getByRole("button", { name: /Explain/ })))
    const payload = state.mutate.mock.calls[0]![0] as ErrorExplainPayload
    expect(payload).toMatchObject({ projectId: "project-1", error: { level: "exception", count: 5 }, page: "https://app.test/users", browser: "Chrome 131" })

    const card = within(row).getByText("AI explanation").closest("[data-cy='error-explanation']") as HTMLElement
    for (const title of ["Problem", "Likely cause", "Where to investigate", "Suggested fix"]) expect(within(card).getByText(title)).toBeTruthy()
    expect(within(card).getByText(explanation.summary)).toBeTruthy()
    expect(within(card).getByText("/src/components/UserList.tsx:12, where users.map runs")).toBeTruthy()
  })

  it("copies the agent prompt with the error, stack and context", async () => {
    state.mutate.mockImplementation((_payload: ErrorExplainPayload, opts: { onSuccess: (data: FailureExplanation) => void }) => opts.onSuccess(explanation))
    const row = await openConsole()
    await act(async () => fireEvent.click(within(row).getByRole("button", { name: /Explain/ })))
    fireEvent.click(within(row).getByRole("button", { name: /Agent prompt/ }))

    expect(state.copied).toHaveLength(1)
    expect(state.copied[0]!.what).toBe("Agent prompt")
    expect(state.copied[0]!.text).toContain("# Fix bug: TypeError: Cannot read properties of undefined (reading 'map')")
    expect(state.copied[0]!.text).toContain(STACK[0]!.trim())
    expect(state.copied[0]!.text).toContain("GET /api/v1/users → 500")
    expect(state.copied[0]!.text).toContain("- Likely cause: GET /api/v1/users failed with 500")
  })

  it("shows the error when the AI can't answer", async () => {
    state.mutate.mockImplementation((_payload: unknown, opts: { onError: (e: Error) => void }) => opts.onError(new Error("Out of AI tokens")))
    const row = await openConsole()
    await act(async () => fireEvent.click(within(row).getByRole("button", { name: /Explain/ })))
    expect(within(row).getByText("Out of AI tokens")).toBeTruthy()
  })

  it("can't be pressed when AI isn't set up", async () => {
    state.available = false
    const row = await openConsole()
    expect((within(row).getByRole("button", { name: /Explain/ }) as HTMLButtonElement).disabled).toBe(true)
    expect(within(row).getByText(/AI isn't set up for you/)).toBeTruthy()
  })
})
