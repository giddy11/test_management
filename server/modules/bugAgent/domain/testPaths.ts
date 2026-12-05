// modules/bugAgent/domain/testPaths.ts
// Whether a repository path is a test file, for the modes that may only change
// tests. The VS Code extension has the same rule (src/bugs/safety.ts); both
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
