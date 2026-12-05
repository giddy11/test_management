// scripts/zip.mjs — packs dist/ into servicedesk4u-chrome-<version>.zip for
// the Chrome Web Store upload. Uses the system's zip tool: PowerShell's
// Compress-Archive on Windows, `zip` elsewhere.
import { readFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";

const { version } = JSON.parse(readFileSync("static/manifest.json", "utf8"));
const file = `servicedesk4u-chrome-${version}.zip`;
rmSync(file, { force: true });

if (process.platform === "win32") {
  execFileSync("powershell", ["-NoProfile", "-Command", `Compress-Archive -Path dist\\* -DestinationPath ${file}`], { stdio: "inherit" });
} else {
  execFileSync("zip", ["-r", `../${file}`, "."], { cwd: "dist", stdio: "inherit" });
}
console.log(`wrote ${file}`);
