// src/shared/clickLabel.ts
// What a click was on, in words, for the step it becomes: Click “New project”,
// Click the “Email” field, Tick “Remember me”. Read from the element the way a
// person reads a page: its accessible name, its text, its label, never what was
// typed into it (a field's value is not read at all).
//
// Runs in the page (content/clickShot.ts); kept apart so it can be tried on its own.

// What a click means to a person: the nearest thing that does something.
const INTERACTIVE = [
  "a[href]",
  "button",
  "input",
  "select",
  "textarea",
  "summary",
  "label",
  "[role=button]",
  "[role=link]",
  "[role=menuitem]",
  "[role=tab]",
  "[role=checkbox]",
  "[role=radio]",
  "[role=switch]",
  "[role=option]",
  "[role=combobox]",
  "[onclick]",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

const MAX = 60;

// Whitespace made plain; long text cut at a word.
function clean(text: string | null | undefined, max = MAX): string {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

// "firstName" / "first_name" / "first-name" → "first name".
const humanize = (id: string) => clean(id.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[-_.[\]]+/g, " ").toLowerCase());

function labelledBy(el: Element): string {
  const ids = el.getAttribute("aria-labelledby");
  if (!ids) return "";
  return clean(
    ids
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" ")
  );
}

// The words on a button, a link or a tab.
function textOf(el: Element): string {
  const named = clean(el.getAttribute("aria-label")) || labelledBy(el);
  if (named) return named;
  // A big clickable card has too much text to be a name: its first line will do.
  const own = ((el as HTMLElement).innerText ?? el.textContent ?? "").trim();
  const firstLine = clean(own.split(/\r?\n/).find((l) => l.trim()) ?? "");
  // Words, not an icon character (⟳, ×, +): those are better named by a title if there is one.
  if (/[\p{L}\p{N}]/u.test(firstLine)) return firstLine;
  return (
    clean(el.querySelector("img[alt]")?.getAttribute("alt")) ||
    clean(el.getAttribute("title")) ||
    clean(el.querySelector("svg title")?.textContent) ||
    firstLine
  );
}

// What a form field is called: its label, then its placeholder, then its name.
function fieldName(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): string {
  const aria = clean(el.getAttribute("aria-label")) || labelledBy(el);
  if (aria) return aria;
  const label = el.labels?.[0];
  if (label) {
    // The label's own words, not the field inside it.
    const clone = label.cloneNode(true) as HTMLElement;
    clone.querySelectorAll("input,select,textarea,button").forEach((n) => n.remove());
    const words = clean(clone.textContent).replace(/\s*\*$/, "");
    if (words) return words;
  }
  return clean(el.getAttribute("placeholder")) || clean(el.getAttribute("title")) || humanize(el.getAttribute("name") || el.id || "");
}

const quoted = (name: string) => `“${name}”`;

export function describeClick(start: Element | null): string {
  if (!start) return "Click";
  const interactive = start.closest(INTERACTIVE);
  // Not on anything that does something: a short heading or caption can name the
  // click, but a big container's text (or the whole page's) can't.
  if (!interactive) {
    const named = clean(start.getAttribute("aria-label")) || labelledBy(start);
    const whole = clean((start as HTMLElement).innerText ?? start.textContent, MAX + 1);
    const words = named || (whole.length <= MAX && !whole.endsWith("…") ? whole : "");
    return words ? `Click ${quoted(words)}` : "Click on the page";
  }
  const el = interactive;
  // A label with a field inside or beside it is the field.
  const control = el instanceof HTMLLabelElement ? (el.control ?? el) : el;

  if (control instanceof HTMLInputElement) {
    const type = control.type;
    if (type === "button" || type === "submit" || type === "reset" || type === "image") {
      const caption = clean(control.value) || clean(control.getAttribute("alt")) || clean(control.getAttribute("aria-label"));
      return caption ? `Click ${quoted(caption)}` : "Click the button";
    }
    const name = fieldName(control);
    if (type === "checkbox") return name ? `Tick ${quoted(name)}` : "Tick the box";
    if (type === "radio") return name ? `Choose ${quoted(name)}` : "Choose an option";
    return name ? `Click the ${quoted(name)} field` : "Click the field";
  }
  if (control instanceof HTMLTextAreaElement) {
    const name = fieldName(control);
    return name ? `Click the ${quoted(name)} field` : "Click the field";
  }
  if (control instanceof HTMLSelectElement) {
    const name = fieldName(control);
    return name ? `Open the ${quoted(name)} list` : "Open the list";
  }

  const text = textOf(control);
  if (text) return `Click ${quoted(text)}`;
  const tag = control.tagName.toLowerCase();
  if (tag === "a") return "Click the link";
  if (tag === "button" || control.getAttribute("role") === "button") return "Click the button";
  return "Click";
}
