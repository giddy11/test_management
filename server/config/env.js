// config/env.js
// Central, typed access point for all environment variables.
// Nothing else in the codebase reads process.env directly.
require("dotenv").config();
const { trustProxyHops } = require("../shared/utils/trustProxy");

function required(key, fallback) {
  const value = process.env[key] ?? fallback;
  if (value === undefined) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

function bool(key, fallback = false) {
  const value = process.env[key];
  if (value === undefined) return fallback;
  return value === "true" || value === "1";
}

// A whole number of 1 or more, or undefined when the variable isn't set. A typo
// fails at startup rather than reaching the connection pool as NaN.
function positiveInt(key) {
  const raw = process.env[key];
  if (raw === undefined || raw.trim() === "") return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) {
    throw new Error(`${key} must be a whole number of 1 or more (got "${raw}")`);
  }
  return n;
}

const isProduction = process.env.NODE_ENV === "production";

// Encrypts stored AI provider API keys (see shared/utils/secretBox.ts). Optional:
// without it keys can't be saved and AI features stay off. A short secret is a
// configuration mistake, not a choice, so fail fast rather than run weakened.
const aiKeysSecret = process.env.AI_KEYS_SECRET || "";
if (aiKeysSecret && aiKeysSecret.length < 32) {
  throw new Error(
    "AI_KEYS_SECRET must be at least 32 characters — generate one with `openssl rand -base64 32`"
  );
}
if (!aiKeysSecret && isProduction) {
  console.warn("[ai] AI_KEYS_SECRET is not set — AI keys can't be saved and AI features are off");
}

// How outgoing email is delivered: Gmail SMTP via Nodemailer, or a Google Apps
// Script web app. Fail fast on a typo — silently falling back would send mail
// through a different channel than the one the operator asked for.
const EMAIL_PROVIDERS = ["nodemailer", "script"];
const emailProvider = (process.env.EMAIL_PROVIDER || "nodemailer").trim().toLowerCase();
if (!EMAIL_PROVIDERS.includes(emailProvider)) {
  throw new Error(
    `Invalid EMAIL_PROVIDER "${process.env.EMAIL_PROVIDER}" — expected one of: ${EMAIL_PROVIDERS.join(", ")}`
  );
}

const env = {
  nodeEnv: process.env.NODE_ENV || "development",
  isProduction,
  port: Number(process.env.PORT || 4000),
  // Proxies in front of the API whose X-Forwarded-For is believed (see shared/utils/trustProxy).
  trustProxy: trustProxyHops(process.env.TRUST_PROXY, isProduction),
  corsOrigins: (process.env.CORS_ORIGINS || "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean),

  db: {
    host: required("DB_HOST", "localhost"),
    port: Number(process.env.DB_PORT || 5432),
    username: required("DB_USERNAME", "postgres"),
    password: required("DB_PASSWORD", "postgres"),
    // Accept either DB_NAME or DB_DATABASE.
    database: process.env.DB_NAME || required("DB_DATABASE", "testmate"),
    // Optional schema override; defaults to the connection default (public).
    schema: process.env.DB_SCHEMA || undefined,
    // Auto-create schema in development; always opt-in via env for production.
    synchronize: bool("DB_SYNCHRONIZE", !isProduction),
    logging: bool("DB_LOGGING", false),
    ssl: bool("DB_SSL", false),
    // Max connections this process may hold. Unset = the pg default (10). Lower it
    // when the database has a small connection limit shared with other clients:
    // every server, script and database tool pointed at it takes seats from the
    // same total, so keep (servers × this) comfortably under the database's limit.
    poolSize: positiveInt("DB_POOL_MAX"),
    // How long a query waits for a free connection (all of them busy, or the
    // database full) before it fails, instead of hanging until the client gives up.
    connectionTimeoutMs: positiveInt("DB_CONNECT_TIMEOUT_MS") ?? 10_000,
  },

  jwt: {
    // Accept either JWT_ACCESS_SECRET or JWT_SECRET.
    accessSecret:
      process.env.JWT_ACCESS_SECRET || required("JWT_SECRET", "dev-access-secret"),
    accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || "15m",
    refreshSecret: required("JWT_REFRESH_SECRET", "dev-refresh-secret"),
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || "7d",
  },

  google: {
    clientId: process.env.GOOGLE_CLIENT_ID || "",
  },

  email: {
    // "nodemailer" (uses user/password) or "script" (uses scriptUrl).
    provider: emailProvider,
    user: process.env.EMAIL_USER || "",
    password: process.env.EMAIL_PASSWORD || "",
    from: process.env.EMAIL_FROM || "ServiceDesk4u <no-reply@testmate.app>",
    // Google Apps Script web-app /exec URL. Treat as a secret: anyone who has
    // it can send mail as the script owner. Ignored unless provider is "script".
    scriptUrl: process.env.EMAIL_SCRIPT_URL || "",
  },

  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME || "",
    apiKey: process.env.CLOUDINARY_API_KEY || "",
    apiSecret: process.env.CLOUDINARY_API_SECRET || "",
  },

  // Firestore — realtime feature-request comments. On Cloud Run, leave
  // serviceAccountJson unset and grant the runtime service account
  // roles/datastore.user so Application Default Credentials apply instead.
  firebase: {
    projectId: process.env.FIREBASE_PROJECT_ID || "",
    serviceAccountJson: process.env.FIREBASE_SERVICE_ACCOUNT_JSON || "",
  },

  // AI drafting. `configured` is what the settings UI reports as storageReady.
  ai: {
    keysSecret: aiKeysSecret,
    configured: Boolean(aiKeysSecret),
    // Default per-request provider timeout.
    requestTimeoutMs: Number(process.env.AI_REQUEST_TIMEOUT_MS || 90_000),
    // Only for the very longest generations (planning a whole suite).
    longRequestTimeoutMs: Number(process.env.AI_LONG_REQUEST_TIMEOUT_MS || 20 * 60_000),
    // The model that reads text aloud (flow video narration), on a Gemini key. Google renames its
    // preview speech models now and then: set this when the default is retired.
    speechModel: process.env.AI_SPEECH_MODEL || "gemini-3.1-flash-tts-preview",
  },

  // The app's own repository on GitHub, read by the platform owner's Announcements
  // page to list what changed in the last 24 hours. Optional: without it the page
  // works as usual and says how to turn the list on.
  github: {
    // "owner/name". The address copied from the browser works too.
    repo: (process.env.GITHUB_REPO || "")
      .trim()
      .replace(/^https?:\/\/github\.com\//i, "")
      .replace(/(\.git)?\/*$/i, ""),
    // Only needed for a private repository.
    token: (process.env.GITHUB_TOKEN || "").trim(),
  },

  // Used to build links in emails (e.g. password reset). Falls back to the API host.
  appBaseUrl: process.env.APP_BASE_URL || `http://localhost:${process.env.PORT || 4000}`,
  // Frontend URL — used for email links that open the UI (e.g. login button).
  appUrl: process.env.URL || `http://localhost:5173`,

  // Minutes an emailed OTP stays valid (email verification, password reset —
  // these gate real account actions, so they stay short-lived).
  otpTtlMinutes: Number(process.env.OTP_TTL_MINUTES || 15),
  // Minutes a "my tickets" lookup code stays valid. Read-only access to your
  // own ticket history, not an account action, so this is deliberately much
  // longer-lived than otpTtlMinutes — long enough that checking back on a
  // ticket days later doesn't mean emailing yourself a new code every time.
  // Default 7 days.
  ticketLookupCodeTtlMinutes: Number(process.env.TICKET_LOOKUP_CODE_TTL_MINUTES || 7 * 24 * 60),
};

module.exports = { env };
