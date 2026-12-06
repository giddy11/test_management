// templates/testing.ts — "Testing": write or improve unit, integration or end-to-end tests.
import { rulesFor, step, extra, type CategoryDef } from "../template";

const R = rulesFor("change");

const KIND: Record<string, string> = {
  unit: "unit tests",
  integration: "integration tests",
  e2e: "end-to-end tests",
  improve: "tests (improving the existing ones)",
};

export const testing: CategoryDef = {
  id: "testing",
  label: "Testing",
  icon: "🧪",
  description: "Write or improve unit, integration or end-to-end tests.",
  mode: "change",
  fields: [
    { id: "target", label: "Code to test", kind: "text", required: "unless-code", placeholder: "server/modules/orders/order.service.ts" },
    {
      id: "kind",
      label: "Kind of test",
      kind: "select",
      options: [
        { value: "any", label: "Whatever fits best" },
        { value: "unit", label: "Unit tests" },
        { value: "integration", label: "Integration tests" },
        { value: "e2e", label: "End-to-end tests" },
        { value: "improve", label: "Improve existing tests" },
      ],
    },
    { id: "behaviours", label: "What should be covered", kind: "area", rows: 3, list: "bullets", placeholder: "Behaviours, cases or scenarios, one per line (optional)" },
    { id: "framework", label: "Test framework", kind: "text", placeholder: "Jest, Vitest, pytest… (optional; detected if left empty)" },
  ],
  title: (v) => `Tests: ${v.target || "the selected code"}`,
  objective: (v, c) =>
    `Write ${KIND[v.kind] ?? "tests"} for ${c.focus ?? "the code below"} that pin down what it should do and catch regressions.`,
  instructions: (v, c) => [
    R("understand", c, {
      text: `Understand ${c.focus ?? "the code under test"} first: what it does, its inputs, outputs, side effects and error cases, and what it depends on.`,
      short: "Understand the code under test, its inputs, outputs and dependencies.",
    }),
    R("identify", c, `Find the project's existing tests, helpers, fixtures and mocks${v.framework ? ` (framework: ${v.framework.trim()})` : " and which framework it uses"}, and where tests for this kind of code live.`),
    step("List the behaviours and edge cases to cover before writing anything: the main path, boundaries, invalid input, error paths, permissions and async or concurrent cases. Then write a test for each.", "List the behaviours and edge cases first, then write a test for each."),
    R("rootCause", c, "Test behaviour, not implementation. If a test fails, work out whether the code or the test is wrong before touching either; never just change the expected value to match."),
    R("edgeCases", c, "Cover the boundaries and failure modes, not only the happy path."),
    R("implement", c, "Write the tests in the files and style the project already uses. Don't leave placeholders or TODO tests."),
    R("tests", c, {
      text: v.kind === "integration"
        ? "Use real collaborators where the project's other integration tests do, and a scratch or in-memory database, never a shared or production one."
        : v.kind === "e2e"
          ? "Drive the real flow the way a user would, using the project's existing end-to-end setup and selectors, and keep it stable (wait for conditions, not fixed delays)."
          : "Isolate the code under test with the project's own mocking approach. Make tests deterministic, independent and readable (arrange, act, assert; descriptive names).",
      short: "Make tests deterministic, independent and readable.",
    }),
    R("runTests", c, "Run the new tests and the surrounding suite and report the results. Check that each new test can actually fail, by briefly breaking the behaviour or reasoning it through."),
    R("reuse", c, "Reuse the existing fixtures, factories and helpers instead of writing new ones."),
    extra("Run the new tests more than once (and in a different order, if the runner allows) to catch flakiness."),
  ],
  constraints: (v, c) => [
    step("Don't change production code to make a test pass. If a test exposes a real bug, report it (and mark the test clearly) instead of fixing it silently.", "Don't change production code to make tests pass; report bugs you find."),
    R("conventions", c),
    R("minimal", c, "Change only test files and test helpers. No unrelated cleanup."),
    step("Don't delete or weaken existing tests, and don't write tests without assertions or that only assert a snapshot of the current output."),
    step("Don't call real external services (network, payment, email) unless the project's tests already do."),
  ],
  deliverables: (v, c) => [
    step("The tests added or changed, and what each one covers."),
    R("filesChanged", c),
    step("The test results, and any test that fails or is skipped, with the reason."),
    R("assumptions", c, "Coverage gaps that remain, assumptions, and any bugs the tests exposed."),
  ],
};
