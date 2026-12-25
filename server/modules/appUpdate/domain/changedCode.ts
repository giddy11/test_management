// modules/appUpdate/domain/changedCode.ts
// What a change did to the app, cut down to what the AI needs to say what's new:
// the files it touched, and the lines it added to and removed from the code.
import type { GithubFile } from "../../../infrastructure/github/githubClient";

// For all the changes together: about 20,000 tokens.
const MAX_CHARS = 60_000;
const MAX_FILES = 60;
const MAX_LINE = 300;

// Only the app's own code is shown. Anything else is mentioned by name: it says
// little about what's new, and a backup, data or settings file can hold things
// that mustn't be sent to an AI provider.
const CODE = /\.(tsx?|jsx?|mjs|html)$/i;
const NOT_THE_APP = /^docs\/|(^|\/)(tests?|__tests__|cypress|scripts|migrations)\/|\.(test|spec|cy|config)\.\w+$/i;

// The unchanged lines around a change, the imports and the blank lines are half
// of a diff, and none of them is news.
const changedLines = (patch: string) =>
  patch
    .split("\n")
    .filter((line) => /^[+-]\s*\S/.test(line) && !/^[+-]\s*import\s/.test(line))
    .map((line) => (line[0] + line.slice(1).trim()).slice(0, MAX_LINE))
    .join("\n");

function fileText(f: GithubFile): string {
  const name = f.status === "modified" ? f.path : `${f.path} (${f.status})`;
  const lines = f.patch && CODE.test(f.path) && !NOT_THE_APP.test(f.path) ? changedLines(f.patch) : "";
  return lines ? `${name}\n${lines}` : name;
}

// Splits `total` between texts of these lengths. What a short one doesn't need
// goes to the longer ones, so one huge file can't crowd out the rest.
function share(lengths: number[], total: number): number[] {
  const shares = lengths.map(() => 0);
  const shortestFirst = lengths.map((_, i) => i).sort((a, b) => lengths[a] - lengths[b]);
  let left = total;
  shortestFirst.forEach((index, done) => {
    shares[index] = Math.min(lengths[index], Math.floor(left / (lengths.length - done)));
    left -= shares[index];
  });
  return shares;
}

const lengthOf = (text: string) => text.length;

// One text per change, in the order given.
export function changedCode(changes: GithubFile[][]): string[] {
  const texts = changes.map((files) => {
    const shown = files.slice(0, MAX_FILES).map(fileText);
    return files.length > MAX_FILES ? [...shown, `and ${files.length - MAX_FILES} more files`] : shown;
  });
  const perChange = share(texts.map((files) => files.join("").length), MAX_CHARS);
  return texts.map((files, i) => {
    const perFile = share(files.map(lengthOf), perChange[i]);
    return files.map((text, j) => (text.length > perFile[j] ? `${text.slice(0, perFile[j])} (cut short)` : text)).join("\n");
  });
}
