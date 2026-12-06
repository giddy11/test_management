// Reading a folder's stack, layout, guidance files and commands from its manifests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, realpath } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { detectStack } from "./stack";

async function tree(files: Record<string, string>): Promise<string> {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "sd4u-stack-")));
  for (const [rel, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await writeFile(path.join(root, rel), text);
  }
  return root;
}

const pkg = (o: object) => JSON.stringify(o);

test("a monorepo: stack per folder, commands, layout, module pattern and guidance files", async () => {
  const root = await tree({
    "package.json": pkg({ name: "root", devDependencies: { cypress: "^13" }, scripts: { "e2e": "cypress run" } }),
    "server/package.json": pkg({ dependencies: { express: "^4", typeorm: "^0.3" }, devDependencies: { typescript: "^5", jest: "^29" }, scripts: { test: "jest", lint: "eslint .", build: "tsc" } }),
    "server/package-lock.json": "{}",
    "server/tsconfig.json": "{}",
    "server/modules/orders/routes/a.ts": "",
    "server/modules/orders/services/a.ts": "",
    "server/modules/users/routes/a.ts": "",
    "server/modules/users/services/a.ts": "",
    "server/modules/users/domain/a.ts": "",
    "client/package.json": pkg({ dependencies: { react: "^18" }, devDependencies: { vite: "^5", typescript: "^5", vitest: "^1" }, scripts: { test: "vitest run", typecheck: "tsc --noEmit" } }),
    "client/pnpm-lock.yaml": "",
    "node_modules/leftpad/package.json": pkg({ name: "leftpad" }),
    "docs/readme.md": "",
    "CLAUDE.md": "# rules",
    ".github/copilot-instructions.md": "# rules",
    "AGENTS.md": "",
  });
  const f = await detectStack(root);

  assert.ok(f.stack.some((s) => s.startsWith("server/ — TypeScript, Express, TypeORM, Jest")), f.stack.join("\n"));
  assert.ok(f.stack.some((s) => s.startsWith("client/ — TypeScript, React, Vite, Vitest")));
  assert.ok(f.stack.some((s) => s.startsWith("Repository root — JavaScript, Cypress")));
  assert.ok(!f.stack.some((s) => /leftpad|node_modules/.test(s)));

  const cmd = (where: string, purpose: string) => f.commands.find((c) => c.where === where && c.purpose === purpose)?.command;
  assert.equal(cmd("server/", "test"), "npm test");
  assert.equal(cmd("server/", "lint"), "npm run lint");
  assert.equal(cmd("server/", "build"), "npm run build");
  assert.equal(cmd("client/", "test"), "pnpm test", "uses the package manager its lock file names");
  assert.equal(cmd("client/", "typecheck"), "pnpm typecheck");

  assert.ok(f.layout.includes("server/ (backend)"));
  assert.ok(f.layout.includes("client/ (frontend)"));
  assert.ok(f.layout.includes("docs/ (documentation)"));
  assert.ok(!f.layout.some((l) => l.includes("node_modules")));
  assert.ok(f.layout.some((l) => /server\/modules\/<name>\/\{routes, services\}/.test(l)), f.layout.join("\n"));

  assert.deepEqual(f.guidance, ["CLAUDE.md", "AGENTS.md", ".github/copilot-instructions.md"]);
});

test("other ecosystems are recognised from their manifests", async () => {
  const root = await tree({
    "api/requirements.txt": "fastapi==0.110\npytest\nsqlalchemy\n",
    "svc/go.mod": "module example.com/svc\n",
    "core/Cargo.toml": "[package]\nname='core'\n",
    "java/pom.xml": "<project/>",
    "dot/App.csproj": "<Project/>",
  });
  const f = await detectStack(root);
  const line = (dir: string) => f.stack.find((s) => s.startsWith(`${dir}/`)) ?? "";
  assert.match(line("api"), /Python, FastAPI, SQLAlchemy, pytest/);
  assert.match(line("svc"), /Go/);
  assert.match(line("core"), /Rust/);
  assert.match(line("java"), /Java, Maven/);
  assert.match(line("dot"), /\.NET/);
  assert.ok(f.commands.some((c) => c.where === "api/" && c.command === "pytest"));
  assert.ok(f.commands.some((c) => c.where === "svc/" && c.command === "go test ./..."));
});

test("an empty or unreadable folder gives empty facts, not an error", async () => {
  const empty = await detectStack(await tree({}));
  assert.deepEqual(empty, { stack: [], layout: [], guidance: [], commands: [] });
  const broken = await detectStack(await tree({ "package.json": "{ not json" }));
  assert.ok(broken.stack[0].includes("JavaScript"));
  const gone = await detectStack(path.join(os.tmpdir(), "sd4u-does-not-exist-xyz"));
  assert.deepEqual(gone.stack, []);
});
