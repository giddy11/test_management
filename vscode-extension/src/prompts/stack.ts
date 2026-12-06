// src/prompts/stack.ts — what a folder says about itself: languages and
// frameworks, how it's laid out, which files give guidance to AI agents, and
// the build/test commands. Read from manifests (package.json, pyproject.toml,
// go.mod …) and folder names. Nothing is executed and nothing is sent anywhere.
import { promises as fs } from "node:fs";
import * as path from "node:path";
import type { StackCommand, StackFacts } from "./types";

const SKIP_DIRS = new Set(["node_modules", "dist", "build", "out", "coverage", "vendor", "venv", "env", "target", "bin", "obj", "__pycache__", "tmp", "temp"]);
const MAX_SUBDIRS = 20;
const MAX_MANIFEST_BYTES = 300_000;

// Files that tell AI agents (or people) how this project wants to be worked on.
const GUIDANCE = ["CLAUDE.md", "AGENTS.md", ".cursorrules", ".windsurfrules", ".github/copilot-instructions.md", "CONTRIBUTING.md", "ARCHITECTURE.md", "docs/ARCHITECTURE.md"];
const GUIDANCE_DIRS = [".cursor/rules"];

// What a top-level folder is usually for.
const ROLE: [RegExp, string][] = [
  [/^(server|backend|api|services?)$/i, "backend"],
  [/^(client|frontend|web|ui|webapp|app)$/i, "frontend"],
  [/^(mobile|android|ios)$/i, "mobile app"],
  [/^(docs?|documentation)$/i, "documentation"],
  [/^(tests?|__tests__|e2e|cypress|spec)$/i, "tests"],
  [/^(scripts?|tools?)$/i, "scripts"],
  [/^(packages|libs?|shared|common|core)$/i, "shared code"],
  [/^(infra|infrastructure|deploy|terraform|k8s|helm|docker)$/i, "infrastructure"],
  [/^(vscode-extension|extension)$/i, "editor extension"],
  [/^(src|source)$/i, "source"],
  [/^(migrations?|db|database|prisma)$/i, "database"],
];

// package.json dependency → name shown, in the order they are listed.
const NODE_STACK: [string, string][] = [
  ["next", "Next.js"], ["nuxt", "Nuxt"], ["react", "React"], ["vue", "Vue"], ["@angular/core", "Angular"], ["svelte", "Svelte"], ["react-native", "React Native"],
  ["express", "Express"], ["fastify", "Fastify"], ["@nestjs/core", "NestJS"], ["koa", "Koa"], ["electron", "Electron"],
  ["typeorm", "TypeORM"], ["prisma", "Prisma"], ["@prisma/client", "Prisma"], ["sequelize", "Sequelize"], ["mongoose", "Mongoose"], ["knex", "Knex"], ["drizzle-orm", "Drizzle"], ["pg", "PostgreSQL"], ["mysql2", "MySQL"], ["firebase", "Firebase"], ["firebase-admin", "Firebase"],
  ["graphql", "GraphQL"], ["socket.io", "Socket.IO"], ["zod", "Zod"], ["@reduxjs/toolkit", "Redux Toolkit"], ["@tanstack/react-query", "TanStack Query"], ["tailwindcss", "Tailwind CSS"], ["@mui/material", "MUI"],
  ["vite", "Vite"], ["webpack", "webpack"], ["esbuild", "esbuild"],
  ["jest", "Jest"], ["vitest", "Vitest"], ["mocha", "Mocha"], ["cypress", "Cypress"], ["@playwright/test", "Playwright"], ["@testing-library/react", "Testing Library"],
];

const exists = (p: string) => fs.access(p).then(() => true, () => false);
const isDir = (p: string) => fs.stat(p).then((s) => s.isDirectory(), () => false);

async function readText(p: string): Promise<string> {
  try {
    const st = await fs.stat(p);
    if (!st.isFile() || st.size > MAX_MANIFEST_BYTES) return "";
    return await fs.readFile(p, "utf8");
  } catch {
    return "";
  }
}

async function subdirs(root: string): Promise<string[]> {
  const names = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
  return names
    .filter((d) => d.isDirectory() && !d.name.startsWith(".") && !SKIP_DIRS.has(d.name))
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b))
    .slice(0, MAX_SUBDIRS);
}

async function packageManager(dir: string, root: string): Promise<"npm" | "yarn" | "pnpm" | "bun"> {
  for (const d of [dir, root]) {
    if (await exists(path.join(d, "pnpm-lock.yaml"))) return "pnpm";
    if (await exists(path.join(d, "yarn.lock"))) return "yarn";
    if ((await exists(path.join(d, "bun.lockb"))) || (await exists(path.join(d, "bun.lock")))) return "bun";
    if (await exists(path.join(d, "package-lock.json"))) return "npm";
  }
  return "npm";
}

const runScript = (pm: string, name: string) =>
  pm === "npm" ? (name === "test" ? "npm test" : `npm run ${name}`) : pm === "yarn" ? `yarn ${name}` : pm === "pnpm" ? `pnpm ${name}` : `bun run ${name}`;

interface Found {
  where: string;
  labels: string[];
  commands: StackCommand[];
}

async function inspectDir(dir: string, root: string): Promise<Found | null> {
  const rel = path.relative(root, dir).split(path.sep).join("/");
  const where = rel ? `${rel}/` : "the repository root";
  const labels: string[] = [];
  const commands: StackCommand[] = [];
  const add = (...l: string[]) => l.forEach((x) => !labels.includes(x) && labels.push(x));

  const pkgText = await readText(path.join(dir, "package.json"));
  if (pkgText) {
    let pkg: { dependencies?: Record<string, string>; devDependencies?: Record<string, string>; scripts?: Record<string, string>; engines?: Record<string, string> } = {};
    try {
      pkg = JSON.parse(pkgText);
    } catch {
      /* not JSON: nothing to learn here */
    }
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    if (deps.typescript || (await exists(path.join(dir, "tsconfig.json")))) add("TypeScript");
    else add("JavaScript");
    if (pkg.engines?.vscode) add("VS Code extension");
    for (const [dep, name] of NODE_STACK) if (deps[dep]) add(name);
    const pm = await packageManager(dir, root);
    const scripts = pkg.scripts ?? {};
    const pick = (purpose: StackCommand["purpose"], names: string[]) => {
      const n = names.find((x) => scripts[x]);
      if (n) commands.push({ where, command: runScript(pm, n), purpose });
    };
    pick("test", ["test", "test:unit"]);
    pick("lint", ["lint"]);
    pick("typecheck", ["typecheck", "type-check", "tsc", "check-types"]);
    pick("build", ["build"]);
  }

  const py = (await readText(path.join(dir, "pyproject.toml"))) + (await readText(path.join(dir, "requirements.txt"))) + (await readText(path.join(dir, "setup.py")));
  if (py || (await exists(path.join(dir, "manage.py")))) {
    add("Python");
    for (const [re, name] of [[/django/i, "Django"], [/flask/i, "Flask"], [/fastapi/i, "FastAPI"], [/sqlalchemy/i, "SQLAlchemy"], [/pydantic/i, "Pydantic"]] as const) if (re.test(py)) add(name);
    if (/pytest/i.test(py) || (await exists(path.join(dir, "pytest.ini"))) || (await exists(path.join(dir, "conftest.py")))) {
      add("pytest");
      commands.push({ where, command: "pytest", purpose: "test" });
    }
  }
  if (await exists(path.join(dir, "go.mod"))) {
    add("Go");
    commands.push({ where, command: "go test ./...", purpose: "test" });
  }
  if (await exists(path.join(dir, "Cargo.toml"))) {
    add("Rust");
    commands.push({ where, command: "cargo test", purpose: "test" });
  }
  const files = await fs.readdir(dir).catch(() => [] as string[]);
  if (await exists(path.join(dir, "pom.xml"))) {
    add("Java", "Maven");
    commands.push({ where, command: "mvn test", purpose: "test" });
  } else if (files.some((f) => /^build\.gradle(\.kts)?$/.test(f))) {
    add("Java/Kotlin", "Gradle");
    commands.push({ where, command: "./gradlew test", purpose: "test" });
  }
  if (files.some((f) => /\.(sln|csproj)$/.test(f))) {
    add(".NET");
    commands.push({ where, command: "dotnet test", purpose: "test" });
  }
  const composer = await readText(path.join(dir, "composer.json"));
  if (composer) {
    add("PHP");
    if (/laravel\/framework/.test(composer)) add("Laravel");
    if (/symfony\//.test(composer)) add("Symfony");
  }
  const gemfile = await readText(path.join(dir, "Gemfile"));
  if (gemfile) {
    add("Ruby");
    if (/\brails\b/.test(gemfile)) add("Rails");
  }
  return labels.length ? { where, labels, commands } : null;
}

// "Feature modules follow server/modules/<name>/{routes, services, tests}": the
// sub-folders most modules share, when the project is organised by module.
async function modulePatterns(root: string, dirs: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const d of ["", ...dirs]) {
    for (const parent of ["modules", "src/modules", "features", "src/features", "domains", "src/domains"]) {
      const base = path.join(root, d, parent);
      if (!(await isDir(base))) continue;
      const mods = (await subdirs(base)).slice(0, 8);
      if (mods.length < 2) continue;
      const counts = new Map<string, number>();
      for (const m of mods) for (const s of await subdirs(path.join(base, m))) counts.set(s, (counts.get(s) ?? 0) + 1);
      const shared = [...counts.entries()].filter(([, n]) => n >= Math.max(2, Math.ceil(mods.length / 2))).map(([s]) => s).sort();
      const rel = [d, parent].filter(Boolean).join("/");
      if (shared.length) out.push(`Organised by ${path.basename(parent)}: ${rel}/<name>/{${shared.join(", ")}}, ${mods.length}${mods.length === 8 ? "+" : ""} of them`);
      else out.push(`Organised by ${path.basename(parent)}: ${rel}/ (${mods.slice(0, 5).join(", ")}${mods.length > 5 ? ", …" : ""})`);
      if (out.length >= 3) return out;
    }
  }
  return out;
}

export async function detectStack(root: string): Promise<StackFacts> {
  const dirs = await subdirs(root);
  const found: Found[] = [];
  for (const dir of [root, ...dirs.map((d) => path.join(root, d))]) {
    const f = await inspectDir(dir, root);
    if (f) found.push(f);
  }

  const stack = found.map((f) => `${f.where === "the repository root" ? "Repository root" : f.where} — ${f.labels.join(", ")}`);
  const commands = found.flatMap((f) => f.commands).slice(0, 12);

  const layout = dirs.slice(0, 12).map((d) => {
    const role = ROLE.find(([re]) => re.test(d))?.[1];
    return role ? `${d}/ (${role})` : `${d}/`;
  });
  layout.push(...(await modulePatterns(root, dirs)));

  const guidance: string[] = [];
  for (const g of GUIDANCE) if (await exists(path.join(root, g))) guidance.push(g);
  for (const g of GUIDANCE_DIRS) if (await isDir(path.join(root, g))) guidance.push(`${g}/`);

  return { stack, layout, guidance, commands };
}
