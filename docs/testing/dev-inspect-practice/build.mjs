// docs/testing/dev-inspect-practice/build.mjs
// Builds src/practice.ts into dist/app.min.js, minified, with a source map
// that carries the source (for the five lines shown on hover). The built files
// are kept in the repository, so testers don't need to run this.
// Uses the Chrome extension's esbuild: run `npm install` in chrome-extension/ first.
//   node docs/testing/dev-inspect-practice/build.mjs
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const require = createRequire(new URL("../../../chrome-extension/package.json", import.meta.url));
const { build } = require("esbuild");

await build({
  entryPoints: [`${here}src/practice.ts`],
  outfile: `${here}dist/app.min.js`,
  bundle: true,
  minify: true,
  keepNames: true, // listener names stay readable in "what took the click"
  sourcemap: true,
  sourcesContent: true,
  target: "es2020",
  format: "iife",
});
console.log("Built dist/app.min.js and dist/app.min.js.map");
