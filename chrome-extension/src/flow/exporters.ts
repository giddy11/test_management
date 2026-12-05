// src/flow/exporters.ts
// A recorded flow as a Cypress or Playwright test. Locators are picked the way
// each tool recommends: a test id first, then role and name (Playwright) or
// text (Cypress), then a CSS selector that doesn't depend on position, and a
// positional one only as the last resort (flagged with a TODO). Passwords
// come from the environment, never from the file.
import type { Flow, FlowAction, FlowTarget } from "../shared/types";

export type Framework = "cypress" | "playwright";

const str = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/\r?\n/g, "\\n")}'`;
const attrSelector = (name: string, value: string) => `[${name}="${value.replace(/["\\]/g, (c) => `\\${c}`)}"]`;
const regex = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
// Names were shortened with "…" when long: match the start instead.
const nameOf = (t: FlowTarget) => {
  const n = t.name ?? "";
  return n.endsWith("…") ? { name: n.slice(0, -1), exact: false } : { name: n, exact: true };
};
const CLICKABLE_ROLES = new Set(["button", "link", "tab", "menuitem", "checkbox", "radio", "switch", "option"]);

function cyLocator(t: FlowTarget): { code: string; todo: boolean } {
  if (t.testIdAttr && t.testId) return { code: `cy.get(${str(attrSelector(t.testIdAttr, t.testId))})`, todo: false };
  if (t.stable) return { code: `cy.get(${str(t.css)})`, todo: false };
  if (t.name && t.role && CLICKABLE_ROLES.has(t.role)) {
    const scope = ["a", "button", "input", "summary"].includes(t.tag) ? t.tag : `[role="${t.role}"]`;
    return { code: `cy.contains(${str(scope)}, ${str(nameOf(t).name)})`, todo: false };
  }
  return { code: `cy.get(${str(t.css)})`, todo: true };
}

function pwLocator(t: FlowTarget): { code: string; todo: boolean } {
  if (t.testIdAttr === "data-testid" && t.testId) return { code: `page.getByTestId(${str(t.testId)})`, todo: false };
  if (t.testIdAttr && t.testId) return { code: `page.locator(${str(attrSelector(t.testIdAttr, t.testId))})`, todo: false };
  if (t.name && t.role && CLICKABLE_ROLES.has(t.role)) {
    const { name, exact } = nameOf(t);
    return { code: `page.getByRole(${str(t.role)}, { name: ${str(name)}${exact ? ", exact: true" : ""} })`, todo: false };
  }
  if (t.stable) return { code: `page.locator(${str(t.css)})`, todo: false };
  if (t.label) return { code: `page.getByLabel(${str(t.label)})`, todo: false };
  return { code: `page.locator(${str(t.css)})`, todo: true };
}

const TODO = " // TODO: positional selector, give this element a data-testid";

function cypressLine(a: FlowAction): string | null {
  const key = (k: string) => (k === "Enter" ? "{enter}" : k === "Escape" ? "{esc}" : `{${k.toLowerCase()}}`);
  if (a.kind === "navigate") return `cy.visit(${str(a.value ?? a.url)});`;
  if (a.kind === "expectText") return `cy.contains(${str(a.value ?? "")}).should('be.visible');`;
  if (a.kind === "expectUrl") return `cy.location('pathname').should('eq', ${str(a.value ?? "")});`;
  if (!a.target) return null;
  const { code, todo } = cyLocator(a.target);
  const tail = todo ? TODO : "";
  switch (a.kind) {
    case "click":
      return `${code}.click();${tail}`;
    case "fill":
      if (a.secret) return `${code}.clear().type(Cypress.env('PASSWORD'), { log: false });${tail}`;
      return a.value ? `${code}.clear().type(${str(a.value.replace(/\{/g, "{{}"))});${tail}` : `${code}.clear();${tail}`;
    case "select":
      return `${code}.select(${str(a.value ?? "")});${tail}`;
    case "check":
      return `${code}.check();${tail}`;
    case "uncheck":
      return `${code}.uncheck();${tail}`;
    case "press":
      return `${code}.type(${str(key(a.value ?? "Enter"))});${tail}`;
  }
  return null;
}

function playwrightLine(a: FlowAction): string | null {
  if (a.kind === "navigate") return `await page.goto(${str(a.value ?? a.url)});`;
  if (a.kind === "expectText") return `await expect(page.getByText(${str(a.value ?? "")}).first()).toBeVisible();`;
  if (a.kind === "expectUrl") return `await expect(page).toHaveURL(new RegExp(${str(`${regex(a.value ?? "")}(?:[?#]|$)`)}));`;
  if (!a.target) return null;
  const { code, todo } = pwLocator(a.target);
  const tail = todo ? TODO : "";
  switch (a.kind) {
    case "click":
      return `await ${code}.click();${tail}`;
    case "fill":
      return a.secret ? `await ${code}.fill(process.env.PASSWORD ?? '');${tail}` : `await ${code}.fill(${str(a.value ?? "")});${tail}`;
    case "select":
      return `await ${code}.selectOption({ label: ${str(a.value ?? "")} });${tail}`;
    case "check":
      return `await ${code}.check();${tail}`;
    case "uncheck":
      return `await ${code}.uncheck();${tail}`;
    case "press":
      return `await ${code}.press(${str(a.value ?? "Enter")});${tail}`;
  }
  return null;
}

export function exportFlow(flow: Flow, framework: Framework, testName: string): string {
  const name = testName.trim() || flow.title || "Recorded flow";
  const secret = flow.actions.some((a) => a.secret);
  const date = new Date(flow.createdAt).toISOString().slice(0, 10);
  const body: string[] = [];
  flow.actions.forEach((a, i) => {
    const line = framework === "cypress" ? cypressLine(a) : playwrightLine(a);
    if (!line) return;
    body.push(`// ${i + 1}. ${a.text.replace(/\r?\n/g, " ")}`, line);
  });
  const indent = (lines: string[], n: number) => lines.map((l) => " ".repeat(n) + l).join("\n");
  const header = [`// ${name}`, `// Recorded with ServiceDesk4u on ${date}, starting at ${flow.startUrl}`];
  if (framework === "cypress") {
    if (secret) header.push("// The password comes from the environment: npx cypress run --env PASSWORD=…");
    return `${header.join("\n")}\n\ndescribe(${str(flow.title || name)}, () => {\n  it(${str(name)}, () => {\n${indent(body, 4)}\n  });\n});\n`;
  }
  if (secret) header.push("// The password comes from the environment: PASSWORD=… npx playwright test");
  return `${header.join("\n")}\nimport { test, expect } from '@playwright/test';\n\ntest(${str(name)}, async ({ page }) => {\n${indent(body, 2)}\n});\n`;
}

export const fileNameFor = (testName: string, framework: Framework) => {
  const base = (testName || "recorded-flow").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "recorded-flow";
  return framework === "cypress" ? `${base}.cy.ts` : `${base}.spec.ts`;
};
