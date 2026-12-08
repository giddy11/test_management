// src/content/redact.ts
// What the browser log keeps of a request and of its response (pageHook.ts): a
// short copy of the text with secret-looking values hidden. Nothing leaves the
// page before this has run.

export const BODY_TYPES = /json|xml|text\/plain|x-www-form-urlencoded/i;
export const BODY_LIMIT = { failed: 3000, ok: 1500 };
export const REQUEST_LIMIT = 3000;
const REQUEST_PARSE_LIMIT = 1_000_000; // a bigger body is only described
const REQUEST_VALUE_LIMIT = 200; // each long value is cut, so every field still shows
export const BODY_READ_LIMIT = 64 * 1024; // read no more than this to find what to keep
// A successful answer from one of these is the secret itself, so only failures are kept.
export const AUTH_PATH = /\/(auth|login|logout|signin|sign-in|token|oauth|session|password|refresh|2fa|mfa|otp)(\/|$)/i;

// Keys whose string value is hidden. "passed" or "tokens" (a count) aren't
// secrets, so a password needs to be called one, and a bare pass or pin must
// be the whole key.
const SECRET_KEY = /pass(word|wd|code|phrase)|^"(pass|pin|otp)"$|secret|token|authori[sz]ation|api[-_]?key|cookie|cvv|cvc|card[-_]?(number|no)|iban|ssn|credential|private[-_]?key|session[-_]?(id|key)/i;
// The few that are numbers: a PIN, a one-time code, a card's security code.
const NUMERIC_SECRET_KEY = /^"(pin|otp|passcode|cvv|cvc|ssn)"$|card[-_]?(number|no)/i;

export function hideSecrets(text: string): string {
  return (
    text
      // "password": "…", "pin": 1234 — the value of a secret-looking key, in JSON
      .replace(/("(?:[^"\\]|\\.)*")(\s*:\s*)("(?:[^"\\]|\\.)*"|-?\d[\d.eE+-]*|true|false)/g, (match, key: string, colon: string, value: string) =>
        (value.startsWith('"') ? SECRET_KEY.test(key) : NUMERIC_SECRET_KEY.test(key)) ? `${key}${colon}"[hidden]"` : match
      )
      // anything that looks like a JWT or a bearer token
      .replace(/eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g, "[hidden token]")
      .replace(/\bBearer\s+[\w.~+/=-]{10,}/gi, "Bearer [hidden]")
      // password=…, token: …, Authorization: Bearer … — the same in plain text and form data
      .replace(/\b(pass(?:word|wd|code)?|secret|token|api[-_]?key|authorization)\b(\s*[=:]\s*)(?:Bearer\s+)?[^\s&,;"']+/gi, (_m, key: string, sep: string) => `${key}${sep}[hidden]`)
  );
}

// ── What the page sent ───────────────────────────────────────────────────────
// This is what people typed, so it's treated with more care than an answer:
// nothing at all from sign-in, password and verification addresses, and the
// rest is checked field by field, whatever the value's type.
export const PRIVATE_REQUEST_PATH = /\/[^/]*(password|login|log-in|signin|sign-in|signup|sign-up|register|otp|2fa|mfa|verify)[^/]*(\/|$)|\/(auth|token|oauth2?|session|refresh|pin)(\/|$)/i;
// On top of SECRET_KEY: one-time codes, bank and card details, identity numbers.
const PRIVATE_FIELD = /pwd|otp|^(pin|pan|nin|bvn|card)$|(verification|security|auth|mfa|sms)[-_]?code|pin[-_]?(code|number)|account[-_]?(number|no)$|routing|sort[-_]?code|expiry|exp[-_]?(month|year|date)|national[-_]?id|passport/i;

const isPrivate = (key: string) => PRIVATE_FIELD.test(key) || SECRET_KEY.test(JSON.stringify(key)) || NUMERIC_SECRET_KEY.test(JSON.stringify(key));

// 13 to 19 digits that pass the card check digit, spaced or dashed or not.
function hideCards(text: string): string {
  return text.replace(/\b\d(?:[ -]?\d){12,18}\b/g, (match) => {
    let sum = 0;
    [...match.replace(/\D/g, "")].reverse().forEach((c, i) => {
      const n = Number(c) * (i % 2 ? 2 : 1);
      sum += n > 9 ? n - 9 : n;
    });
    return sum % 10 === 0 ? "[hidden card]" : match;
  });
}

function cleanValue(value: unknown, depth = 0): unknown {
  if (typeof value === "string") {
    const text = hideCards(hideSecrets(value));
    return text.length > REQUEST_VALUE_LIMIT ? `${text.slice(0, REQUEST_VALUE_LIMIT)}… (${value.length} characters)` : text;
  }
  if (typeof value === "number") return hideCards(String(value)) === String(value) ? value : "[hidden card]";
  if (!value || typeof value !== "object") return value;
  if (depth > 12) return "…";
  if (Array.isArray(value)) return value.map((v) => cleanValue(v, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, isPrivate(k) && v !== null && v !== "" ? "[hidden]" : cleanValue(v, depth + 1)]));
}

// "a=1&b=2" as an object; a name that repeats becomes a list.
export function formFields(entries: Iterable<[string, unknown]>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of entries) out[k] = k in out ? ([] as unknown[]).concat(out[k], v) : v;
  return out;
}

// The body as it was sent: JSON text, "a=1&b=2", or form fields already apart.
export function shapeRequest(body: string | Record<string, unknown>): { request: string; requestCut?: true } | undefined {
  let text: string;
  if (typeof body !== "string") text = JSON.stringify(cleanValue(body));
  else if (!body.trim()) return undefined;
  else if (body.length > REQUEST_PARSE_LIMIT) text = `[not kept: ${body.length} characters]`;
  else {
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      if (/^[^=&\s<{[]+=[^\s]*$/.test(body)) parsed = formFields(new URLSearchParams(body));
    }
    text = parsed !== undefined ? JSON.stringify(cleanValue(parsed)) : hideCards(hideSecrets(body)).replace(/\s+/g, " ").trim();
  }
  return text.length > REQUEST_LIMIT ? { request: text.slice(0, REQUEST_LIMIT), requestCut: true } : { request: text };
}

// The copy to keep: secrets hidden first (so a secret split by the cut can't
// leak), whitespace collapsed, then cut to the limit for this kind of answer.
export function shapeBody(raw: string, status: number, more: boolean): { response: string; responseCut?: true } | undefined {
  const text = hideSecrets(raw).replace(/\s+/g, " ").trim();
  if (!text) return undefined;
  const limit = status >= 400 ? BODY_LIMIT.failed : BODY_LIMIT.ok;
  return text.length > limit ? { response: text.slice(0, limit), responseCut: true } : { response: text, ...(more ? { responseCut: true as const } : {}) };
}
