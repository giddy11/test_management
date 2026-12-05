// src/sidepanel/agentPage.ts
// The two functions "Run with AI" injects into the tab being tested
// (chrome.scripting.executeScript, the extension's isolated world):
//
//   readPage   — the page as the AI sees it: its interactive elements, each
//                with a [number] (kept on the element as data-sd4u-ref), the
//                messages on screen, and the visible text. Values of password
//                and other secret fields are never included.
//   actOnPage  — one action on a numbered element: click, type, select, a key,
//                or scroll. Refuses to type into password and other secret
//                fields.
//
// Both are serialised and run in the page, so each must be self-contained: no
// imports, no module-level helpers, everything through the arguments.

export interface PageReading {
  url: string;
  title: string;
  outline: string;
}

export interface PageAction {
  action: "click" | "type" | "select" | "press" | "scroll";
  ref: number;
  text: string;
  key: string;
  direction: "down" | "up";
}

export interface ActResult {
  ok: boolean;
  message: string;
}

export function readPage(maxChars: number, badge: string): PageReading {
  const REF = "data-sd4u-ref";
  const MINE = "data-sd4u-agent";
  const MAX_ELEMENTS = 300;
  const SECRET = /pass(word)?|pwd|card|cvv|cvc|iban|ssn|secret|token|otp|one-time/i;

  // The "AI is testing this page" badge, put back after every page load.
  if (badge && !document.querySelector(`[${MINE}]`)) {
    const b = document.createElement("div");
    b.setAttribute(MINE, "");
    b.textContent = badge;
    b.style.cssText =
      "position:fixed;top:6px;left:50%;transform:translateX(-50%);z-index:2147483647;pointer-events:none;background:#1d4ed8;color:#fff;font:600 12px/1 system-ui,sans-serif;padding:6px 10px;border-radius:999px;box-shadow:0 2px 8px rgb(0 0 0/.25);opacity:.92";
    document.documentElement.append(b);
  }

  const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
  const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  const shown = (el: Element) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const s = getComputedStyle(el);
    return s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0.05;
  };
  const inView = (el: Element) => {
    const r = el.getBoundingClientRect();
    return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  };
  const labelFor = (el: Element): string => {
    const aria = el.getAttribute("aria-label");
    if (aria) return clean(aria);
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      const t = by.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
      if (clean(t)) return clean(t);
    }
    // A label's own words, without the text of the controls inside it (a
    // dropdown's options, say).
    const words = (l: Element | null) => {
      if (!l) return "";
      const copy = l.cloneNode(true) as Element;
      copy.querySelectorAll("input, select, textarea, button").forEach((x) => x.remove());
      return clean(copy.textContent);
    };
    const forId = el.id ? words(document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) : "";
    return forId || words(el.closest("label"));
  };
  const isSecret = (el: Element) =>
    (el instanceof HTMLInputElement && el.type === "password") ||
    SECRET.test(`${el.getAttribute("name") ?? ""} ${el.getAttribute("autocomplete") ?? ""} ${el.id}`) ||
    /^cc-/.test(el.getAttribute("autocomplete") ?? "");

  const roleOf = (el: Element): string => {
    const role = el.getAttribute("role");
    if (role) return role;
    const tag = el.tagName.toLowerCase();
    if (tag === "a") return "link";
    if (tag === "button" || tag === "summary") return "button";
    if (tag === "select") return "dropdown";
    if (tag === "textarea") return "textbox";
    if (tag === "input") {
      const t = (el as HTMLInputElement).type;
      if (t === "checkbox" || t === "radio") return t;
      if (t === "submit" || t === "button" || t === "reset" || t === "image") return "button";
      if (t === "file") return "file-input";
      return t === "text" ? "textbox" : `${t}-field`;
    }
    if ((el as HTMLElement).isContentEditable) return "textbox";
    return "clickable";
  };

  document.querySelectorAll(`[${REF}]`).forEach((el) => el.removeAttribute(REF));
  const candidates = document.querySelectorAll(
    'a[href], button, input:not([type="hidden"]), select, textarea, summary, [contenteditable=""], [contenteditable="true"], [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"], [role="menuitem"], [role="option"], [role="combobox"], [role="textbox"], [role="slider"], [onclick], [tabindex]:not([tabindex="-1"])'
  );
  const lines: string[] = [];
  let n = 0;
  for (const el of candidates) {
    if (n >= MAX_ELEMENTS) break;
    if (el.closest(`[${MINE}]`) || !shown(el)) continue;
    // A clickable wrapper around a single real control adds nothing.
    if ((el.hasAttribute("onclick") || el.hasAttribute("tabindex")) && el.querySelector("a[href], button, input, select, textarea")) continue;
    n++;
    el.setAttribute(REF, String(n));
    const role = roleOf(el);
    const input = el as HTMLInputElement;
    const own = clean((el as HTMLElement).innerText ?? el.textContent);
    let name = labelFor(el);
    if (!name && role !== "textbox" && !role.endsWith("-field") && role !== "dropdown") name = own;
    if (!name) name = clean(el.getAttribute("placeholder") || el.getAttribute("title") || el.getAttribute("alt") || el.querySelector("img[alt]")?.getAttribute("alt") || el.getAttribute("name") || (role === "button" ? input.value : ""));
    const bits = [`[${n}] ${role}${name ? ` "${cut(name, 80)}"` : ""}`];
    if (el instanceof HTMLAnchorElement && el.href) {
      try {
        const u = new URL(el.href);
        bits.push(`→ ${u.origin === location.origin ? u.pathname + u.search : u.href}`.slice(0, 120));
      } catch {
        /* not a real address */
      }
    }
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) bits.push(el.checked ? "checked" : "not checked");
      else if (isSecret(el)) bits.push(el.value ? "(filled in; value hidden)" : "(empty)");
      else if (!(el instanceof HTMLInputElement && ["submit", "button", "reset", "image", "file"].includes(el.type))) {
        bits.push(el.value ? `value="${cut(clean(el.value), 100)}"` : "(empty)");
        const ph = el.getAttribute("placeholder");
        if (ph && ph !== name) bits.push(`placeholder="${cut(clean(ph), 60)}"`);
      }
      if (el.required) bits.push("required");
      if (el.getAttribute("aria-invalid") === "true" || (el.value && !el.checkValidity())) bits.push("invalid");
    } else if (el instanceof HTMLSelectElement) {
      bits.push(`selected="${cut(clean(el.selectedOptions[0]?.textContent), 60)}"`);
      const opts = [...el.options].map((o) => cut(clean(o.textContent), 40));
      bits.push(`options: ${opts.slice(0, 15).join(" | ")}${opts.length > 15 ? ` | …(${opts.length - 15} more)` : ""}`);
    } else {
      const checked = el.getAttribute("aria-checked") ?? el.getAttribute("aria-selected") ?? el.getAttribute("aria-pressed");
      if (checked === "true") bits.push("checked");
      if (el.getAttribute("aria-expanded") === "true") bits.push("expanded");
    }
    if ((el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true") bits.push("disabled");
    if (document.activeElement === el) bits.push("focused");
    if (!inView(el)) bits.push("(scroll to see)");
    lines.push(bits.join(" "));
  }

  // Messages: alerts, toasts and live regions, which is where results show.
  const messages = [...document.querySelectorAll('[role="alert"], [role="status"], [aria-live="assertive"], [aria-live="polite"], [role="alertdialog"], dialog[open]')]
    .filter((el) => !el.closest(`[${MINE}]`) && shown(el))
    .map((el) => cut(clean((el as HTMLElement).innerText), 300))
    .filter(Boolean);

  const scrollMax = Math.max(0, document.documentElement.scrollHeight - innerHeight);
  const head = [
    `The window shows ${innerWidth}×${innerHeight} px, scrolled ${Math.round(scrollY)} of ${Math.round(scrollMax)} px down.`,
    messages.length ? `Messages on screen:\n${[...new Set(messages)].map((m) => `- ${m}`).join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  const elements = `Elements:\n${lines.join("\n") || "(none)"}${n >= MAX_ELEMENTS ? "\n(more elements not listed)" : ""}`;
  const badgeEl = document.querySelector(`[${MINE}]`) as HTMLElement | null;
  if (badgeEl) badgeEl.style.display = "none"; // not part of the page's text
  const text = (document.body?.innerText ?? "").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
  if (badgeEl) badgeEl.style.display = "";
  const room = Math.max(1000, maxChars - head.length - Math.min(elements.length, Math.floor(maxChars * 0.65)) - 40);
  const outline = [head, cut(elements, Math.floor(maxChars * 0.65)), `Visible text:\n${cut(text, room)}`].join("\n\n");
  return { url: location.href, title: document.title, outline: outline.slice(0, maxChars) };
}

export function removeBadge(): void {
  document.querySelectorAll("[data-sd4u-agent]").forEach((el) => el.remove());
  document.querySelectorAll("[data-sd4u-ref]").forEach((el) => el.removeAttribute("data-sd4u-ref"));
}

export function actOnPage(a: PageAction): ActResult {
  const SECRET = /pass(word)?|pwd|card|cvv|cvc|iban|ssn|secret|token|otp|one-time/i;
  const el = a.ref ? (document.querySelector(`[data-sd4u-ref="${a.ref}"]`) as HTMLElement | null) : null;
  if ((a.action === "click" || a.action === "type" || a.action === "select") && !el) {
    return { ok: false, message: `Element [${a.ref}] isn't on the page any more.` };
  }
  const flash = (target: HTMLElement) => {
    const before = target.style.outline;
    const offset = target.style.outlineOffset;
    target.style.outline = "3px solid #2563eb";
    target.style.outlineOffset = "2px";
    setTimeout(() => {
      target.style.outline = before;
      target.style.outlineOffset = offset;
    }, 700);
  };
  const fire = (target: Element, type: string, init: MouseEventInit) =>
    target.dispatchEvent(type.startsWith("pointer") ? new PointerEvent(type, { ...init, pointerType: "mouse", isPrimary: true }) : new MouseEvent(type, init));

  if (el) {
    el.scrollIntoView({ block: "center", inline: "nearest" });
    flash(el);
  }

  switch (a.action) {
    case "click": {
      if ((el as HTMLButtonElement).disabled || el!.getAttribute("aria-disabled") === "true") return { ok: false, message: "It's disabled." };
      const r = el!.getBoundingClientRect();
      const init: MouseEventInit = { bubbles: true, cancelable: true, composed: true, view: window, button: 0, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
      fire(el!, "pointerover", init);
      fire(el!, "mouseover", init);
      fire(el!, "pointerdown", init);
      fire(el!, "mousedown", init);
      el!.focus({ preventScroll: true });
      fire(el!, "pointerup", init);
      fire(el!, "mouseup", init);
      if (typeof el!.click === "function") el!.click();
      else fire(el!, "click", init);
      return { ok: true, message: "done" };
    }
    case "type": {
      const field = el!;
      if (
        (field instanceof HTMLInputElement && field.type === "password") ||
        SECRET.test(`${field.getAttribute("name") ?? ""} ${field.getAttribute("autocomplete") ?? ""} ${field.id}`) ||
        /^cc-/.test(field.getAttribute("autocomplete") ?? "")
      ) {
        return { ok: false, message: "The AI doesn't type passwords or other secrets. Sign in or fill this in yourself, then run the case again." };
      }
      if (field instanceof HTMLInputElement && ["checkbox", "radio", "file", "submit", "button", "image", "reset"].includes(field.type)) {
        return { ok: false, message: `That's a ${field.type}, not a text field.` };
      }
      field.focus({ preventScroll: true });
      if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
        // The prototype's setter, so frameworks that watch the value (React) see the change.
        const proto = field instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
        if (setter) setter.call(field, a.text);
        else field.value = a.text;
        field.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertText", data: a.text }));
        field.dispatchEvent(new Event("change", { bubbles: true }));
        return { ok: true, message: field.value === a.text ? "done" : `done, but the field now shows "${field.value.slice(0, 80)}"` };
      }
      if (field.isContentEditable) {
        const range = document.createRange();
        range.selectNodeContents(field);
        const sel = getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
        document.execCommand("insertText", false, a.text);
        return { ok: true, message: "done" };
      }
      return { ok: false, message: "That isn't a text field." };
    }
    case "select": {
      if (!(el instanceof HTMLSelectElement)) return { ok: false, message: "That isn't a plain dropdown: click it, then click the option." };
      const want = a.text.trim().toLowerCase();
      const opts = [...el.options];
      const opt =
        opts.find((o) => (o.textContent ?? "").trim().toLowerCase() === want) ??
        opts.find((o) => o.value.toLowerCase() === want) ??
        opts.find((o) => (o.textContent ?? "").trim().toLowerCase().includes(want));
      if (!opt) return { ok: false, message: `There's no option "${a.text.slice(0, 60)}".` };
      if (opt.disabled) return { ok: false, message: `The option "${a.text.slice(0, 60)}" is disabled.` };
      el.focus({ preventScroll: true });
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
      if (setter) setter.call(el, opt.value);
      else el.value = opt.value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return { ok: true, message: "done" };
    }
    case "press": {
      const target = (document.activeElement as HTMLElement | null) ?? document.body;
      const codes: Record<string, number> = { Enter: 13, Tab: 9, Escape: 27 };
      const init = { key: a.key, code: a.key, keyCode: codes[a.key] ?? 0, which: codes[a.key] ?? 0, bubbles: true, cancelable: true, composed: true };
      const down = target.dispatchEvent(new KeyboardEvent("keydown", init));
      if (a.key === "Enter") target.dispatchEvent(new KeyboardEvent("keypress", init));
      target.dispatchEvent(new KeyboardEvent("keyup", init));
      if (!down) return { ok: true, message: "done" }; // the page handled it
      if (a.key === "Enter") {
        if (target instanceof HTMLInputElement && target.form) {
          target.form.requestSubmit();
          return { ok: true, message: "done (submitted the form)" };
        }
        if (target instanceof HTMLButtonElement || target instanceof HTMLAnchorElement) {
          target.click();
          return { ok: true, message: "done" };
        }
      }
      if (a.key === "Tab") {
        const focusable = [...document.querySelectorAll<HTMLElement>('a[href], button, input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])')].filter(
          (x) => !(x as HTMLButtonElement).disabled && x.getBoundingClientRect().width > 0
        );
        const next = focusable[focusable.indexOf(target) + 1] ?? focusable[0];
        next?.focus();
        return { ok: true, message: "done" };
      }
      return { ok: true, message: "done" };
    }
    case "scroll": {
      const before = scrollY;
      scrollBy({ top: (a.direction === "up" ? -1 : 1) * Math.round(innerHeight * 0.8), behavior: "instant" as ScrollBehavior });
      return { ok: true, message: scrollY === before ? `the page didn't move (already at the ${a.direction === "up" ? "top" : "bottom"})` : "done" };
    }
  }
  return { ok: false, message: "Unknown action." };
}
