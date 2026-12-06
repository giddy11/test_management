// modules/bugAgent/domain/testPaths.ts
// Whether a repository path is a test file, for the modes that may only change
// tests (and, for setup mode, a test config file or package.json). The VS Code extension has the same rule (src/bugs/safety.ts); both
// check, so neither a prompt nor a modified client can widen it.

const TEST_DIR = /(^|\/)(tests?|__tests__|specs?|e2e|cypress|testing)\//i;
const TEST_FILE = [
  /\.(test|spec|e2e|cy)\.[cm]?[jt]sx?$/i, // login.test.ts, login.spec.js, login.cy.ts
  /(^|\/)test_[^/]+\.py$/i, // test_login.py
  /_test\.(py|go|rb|exs?)$/i, // login_test.go
  /_spec\.rb$/i,
  /Tests?\.(cs|java|kt|swift|php)$/i, // LoginTests.cs, LoginTest.java
];

export function isTestPath(path: string): boolean {
  const p = path.replace(/\\/g, "/");
  return TEST_DIR.test(p) || TEST_FILE.some((re) => re.test(p));
}

// Test runner config and setup files, which "Set up tests" may also write.
// Never the app's own config (vite.config.*, tsconfig*.json, babel config).
const TEST_SETUP_FILE = [
  /^(vitest|jest)\.(config|setup)\.[cm]?[jt]s$/i, // vitest.config.ts, jest.setup.js
  /^setupTests\.[cm]?[jt]sx?$/i, // src/setupTests.ts
  /^tests?[-.]setup\.[cm]?[jt]sx?$/i, // test-setup.ts
  /^conftest\.py$/i,
  /^pytest\.ini$/i,
];

function baseName(path: string): string {
  const p = path.replace(/\\/g, "/");
  return p.slice(p.lastIndexOf("/") + 1);
}

export function isPackageJson(path: string): boolean {
  return baseName(path).toLowerCase() === "package.json";
}

// What setup mode may change: tests, test config/setup files, and a
// package.json (its "scripts" only; the extension compares the rest).
export function isTestSetupPath(path: string): boolean {
  const name = baseName(path);
  return isTestPath(path) || isPackageJson(path) || TEST_SETUP_FILE.some((re) => re.test(name));
}
