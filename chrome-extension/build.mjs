// build.mjs — bundles each entry point into dist/ and copies the static files
// (manifest, pages, styles, icons) next to them. `--watch` rebuilds on change,
// `--minify` is for the store package.
import * as esbuild from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";

const watch = process.argv.includes("--watch");
const minify = process.argv.includes("--minify");

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist", { recursive: true });
const copyStatic = () => {
  cpSync("static", "dist", { recursive: true });
  // The accessibility engine, injected into the page only when you run a check.
  cpSync("node_modules/axe-core/axe.min.js", "dist/axe.min.js");
};
copyStatic();

const options = {
  entryPoints: {
    background: "src/background/index.ts",
    popup: "src/popup/popup.ts",
    sidepanel: "src/sidepanel/sidepanel.ts",
    report: "src/report/report.ts",
    options: "src/options/options.ts",
    replay: "src/replay/replay.ts",
    create: "src/create/create.ts",
    a11y: "src/a11y/a11y.ts",
    layout: "src/layout/layout.ts",
    flow: "src/flow/flow.ts",
    session: "src/session/session.ts",
    recorder: "src/recorder/recorder.ts",
    inspect: "src/inspect/inspect.ts",
    // Content scripts: the hook runs in the page's own world (to see its
    // console and requests), the recorder in the extension's isolated world.
    "content/pageHook": "src/content/pageHook.ts",
    "content/recorder": "src/content/recorder.ts",
    // On pages only while a flow video is recorded with a screenshot at every click.
    "content/clickShot": "src/content/clickShot.ts",
  },
  bundle: true,
  format: "iife",
  target: "chrome120",
  outdir: "dist",
  sourcemap: minify ? false : "linked",
  minify,
  logLevel: "info",
  plugins: [
    {
      name: "copy-static",
      setup(build) {
        build.onEnd(() => copyStatic());
      },
    },
  ],
};

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
} else {
  await esbuild.build(options);
}
