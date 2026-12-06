// src/content/redact.ts
// What the browser log keeps of a response body (pageHook.ts): a short copy of
// the text with secret-looking values hidden. Nothing leaves the page before
// this has run.

export const BODY_TYPES = /json|xml|text\/plain|x-www-form-urlencoded/i;
export const BODY_LIMIT = { failed: 3000, ok: 1500 };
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

// The copy to keep: secrets hidden first (so a secret split by the cut can't
// leak), whitespace collapsed, then cut to the limit for this kind of answer.
export function shapeBody(raw: string, status: number, more: boolean): { response: string; responseCut?: true } | undefined {
  const text = hideSecrets(raw).replace(/\s+/g, " ").trim();
  if (!text) return undefined;
  const limit = status >= 400 ? BODY_LIMIT.failed : BODY_LIMIT.ok;
  return text.length > limit ? { response: text.slice(0, limit), responseCut: true } : { response: text, ...(more ? { responseCut: true as const } : {}) };
}
