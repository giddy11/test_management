// modules/bugAgent/domain/testTooling.ts
// What the bug agent's install_packages action (setup mode) may install: test
// runners and the libraries tests use, as dev dependencies. Nothing that runs
// in the product, no install sources other than the registry (no URLs, git,
// file: or tarballs), and no flags. The VS Code extension has the same list
// (src/bugs/testTooling.ts); both check, and the developer approves the list
// before anything is installed.

export const MAX_TEST_PACKAGES = 12;

const ALLOWED_NAMES = new Set([
  "vitest",
  "jsdom",
  "happy-dom",
  "jest",
  "ts-jest",
  "babel-jest",
  "jest-environment-jsdom",
  "@jest/globals",
  "@types/jest",
  "jest-axe",
  "@types/jest-axe",
  "vitest-axe",
  "axe-core",
  "supertest",
  "@types/supertest",
  "msw",
  "identity-obj-proxy",
  "@vitejs/plugin-react",
  "@babel/preset-env",
  "@babel/preset-react",
  "@babel/preset-typescript",
]);

// Every package in these scopes is test tooling.
const ALLOWED_SCOPES = ["@vitest/", "@testing-library/"];

// "name" or "name@version"; the name may be scoped.
const SPEC = /^((?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*)(?:@(.+))?$/;
// A plain version or range start: 3, ^3.2, ~1.4.0, 29.7.0, 1.0.0-beta.2, latest.
const VERSION = /^(?:[\^~]?\d+(?:\.\d+){0,2}(?:-[\w.]+)?|latest)$/;

export function isTestPackageName(name: string): boolean {
  return ALLOWED_NAMES.has(name) || ALLOWED_SCOPES.some((scope) => name.startsWith(scope) && name.length > scope.length);
}

// Why a package spec can't be installed, or null when it can.
export function testPackageProblem(spec: string): string | null {
  const m = SPEC.exec(spec);
  if (!m) return `${spec}: give a package name, optionally with @version (e.g. vitest@^3)`;
  const [, name, version] = m;
  if (!isTestPackageName(name)) {
    return `${name} isn't test tooling this agent may install (Vitest, Jest, Testing Library, jsdom and the like).`;
  }
  if (version !== undefined && !VERSION.test(version)) {
    return `${spec}: the version must be a plain version or range like 3, ^3.2 or 29.7.0`;
  }
  return null;
}
