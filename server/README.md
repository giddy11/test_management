# ServiceDesk4u — Server

Test Case Management API. PERN stack — **Express · TypeORM · PostgreSQL · Node.js** (JavaScript / CommonJS).

Built to the layered standard: `Validation → Auth → Authorise → Controller → Service → Repository → Entity → DB`, with a single `ApiResponse` envelope on every route.

## Stack & layout

```
server/
├── config/                  env + shared enum constants
├── infrastructure/database/ TypeORM DataSource (all entities registered here)
├── shared/                  ApiResponse, AppError, middleware, jwt/password utils, pagination
└── modules/
    ├── auth/                register · login · refresh · logout · google · me
    ├── project/             CRUD
    ├── testSuite/           CRUD (scoped to a project)
    ├── testCase/            CRUD (scoped to a suite, PG-array steps/tags)
    ├── testRun/             create snapshots the suite's cases; status summary
    └── testRunResult/       list / record pass·fail·blocked·skipped per case
```

Each module owns `entities/ validators/ dto/ repositories/ services/ controllers/ routes/`.
Entities are defined with TypeORM **`EntitySchema`** (no decorators / no build step) and are imported only by their repository.

## Getting started

```bash
npm install
cp .env.example .env   # then fill in real values
npm run dev            # nodemon
# or
npm start
```

### Database
Set the `DB_*` vars in `.env`. In development `synchronize` is on by default (auto-creates
tables); set `DB_SYNCHRONIZE=false` and use migrations in production
(`npm run migration:generate`, `migration:run`). `DB_SCHEMA` is optional (defaults to `public`).

## Auth

| Method | Route | Auth | Body |
|---|---|---|---|
| POST | `/api/v1/auth/register` | – | `firstName, lastName, companyName, email, password` + optional `address, city, state, country` |
| POST | `/api/v1/auth/login` | – | `email, password` |
| POST | `/api/v1/auth/refresh` | – | `refreshToken` (rotated on use) |
| POST | `/api/v1/auth/logout` | – | `refreshToken` (it is the credential; ends that session) |
| POST | `/api/v1/auth/google` | – | `idToken` (Google ID token) |
| POST | `/api/v1/auth/verify-email` | – | `email, code` |
| POST | `/api/v1/auth/resend-verification` | – | `email` |
| POST | `/api/v1/auth/forgot-password` | – | `email` |
| POST | `/api/v1/auth/reset-password` | – | `email, code, newPassword` |
| GET  | `/api/v1/auth/me` | ✓ | – |

- **Registration** is for an organisation user: first/last name + company name (+ optional
  address). The account is created **unverified** and a 6-digit code is emailed; tokens are still
  returned so the app is usable, and `user.isEmailVerified` reflects the state. `verify-email`
  flips it to true.
- **Access token** 15 min (Bearer header). **Refresh token** 7 days — only its SHA-256 hash is
  stored in `refresh_tokens`; refresh rotates (old token is revoked).
- **Email verification & password reset** use one-time codes stored as SHA-256 hashes in
  `otp_codes` (TTL `OTP_TTL_MINUTES`). `forgot-password` never reveals whether an email exists.
- **Google Sign In** verifies the ID token with `google-auth-library`, then upserts the user
  (links to an existing email account if present; marks email verified). Requires `GOOGLE_CLIENT_ID`.
- New accounts default to role `admin` (V1 has no RBAC UI — see spec §15.2).

## Integrations
- **Cloudinary** (`infrastructure/storage/cloudinaryClient.js` + `shared/services/storage.service.js`)
  — image uploads. Configured via `CLOUDINARY_*`. Used by test-case attachments.
- **Email** (`shared/utils/mailer.js`) — one `emailLayout()` brand wrapper. Sends are
  fire-and-forget so a mail failure never breaks a request. Delivery is chosen by
  `EMAIL_PROVIDER`: `nodemailer` (default — Gmail SMTP, uses `EMAIL_USER`/`EMAIL_PASSWORD`/`EMAIL_FROM`)
  or `script` (a Google Apps Script web app, uses `EMAIL_SCRIPT_URL`; mail goes out from the
  script owner's account, so `EMAIL_FROM` is ignored). Restart after changing it.
- **Email log** (`modules/emailLog`, `GET /api/v1/email-logs` and `/email-logs/summary`, platform
  admins only — `emaillog.read`). Every email goes through the one `send()`
  (`shared/utils/mail/emailSender.ts`), which writes one `email_logs` row per recipient: `sent`
  (the provider accepted it — not proof it reached the inbox), `failed`, or `skipped` (not
  configured, or a reserved `.test`/`.example`/`.invalid`/`.localhost` address), plus which provider
  (`gmail` or `script_relay`) was responsible. The message body is never stored, and the subject of
  one-time-code and sign-in-details emails is replaced by a fixed label. A failure to write the log
  never affects sending. Rows older than 90 days are deleted every few hours.

## Test-case attachments (images)
| Method | Route | Notes |
|---|---|---|
| POST | `/api/v1/test-cases/:id/attachments` | multipart, field `images`, ≤10 files, ≤5 MB each, PNG/JPEG/WebP |
| GET  | `/api/v1/test-cases/:id/attachments` | list |
| DELETE | `/api/v1/test-cases/:id/attachments/:attachmentId` | removes from Cloudinary + DB |

Uploads stream straight to Cloudinary (memory only, never disk); both the URL and Cloudinary
`publicId` are persisted so assets can be deleted.

## Resource CRUD

All list endpoints are paginated (`?page&limit`) and return `meta`. Writes are guarded by
`authorise(...)`. Soft delete on projects / suites / cases.

| Resource | Base | List filter |
|---|---|---|
| Projects | `/api/v1/projects` | `search` |
| Test Suites | `/api/v1/test-suites` | `projectId` (required) |
| Test Cases | `/api/v1/test-cases` | `suite` (required), `search` |
| Test Runs | `/api/v1/test-runs` | `projectId` (required) |
| Run Results | `/api/v1/test-run-results` | `runId` (required), `status` |

Creating a **test run** snapshots every case in the suite into pending `test_run_results`.
`GET /test-runs/:id` returns a `summary` of pass/fail/blocked/skipped counts.

## Deployment (Google Cloud Run via GitHub Actions)

Auto-deploys on every push to `main` that touches `server/`. The pipeline
(`.github/workflows/deploy.yml`) **builds the image on the GitHub runner**, pushes it to GCR
(`gcr.io/testmate-f973c/testmate-api`), and `gcloud run deploy --image` swaps traffic — no
Cloud Build source builds. Runtime env vars are managed **separately** on the service (not in the
pipeline). See the root `DEPLOYMENT.md` for the general pattern.

### One-time GCP setup (PowerShell)
```powershell
$P="testmate-f973c"
gcloud config set project $P
gcloud services enable run.googleapis.com containerregistry.googleapis.com artifactregistry.googleapis.com --project $P

gcloud iam service-accounts create github-deployer --display-name "GitHub Actions Deployer" --project $P
$SA="github-deployer@$P.iam.gserviceaccount.com"
foreach ($r in "roles/run.admin","roles/storage.admin","roles/artifactregistry.writer","roles/iam.serviceAccountUser") {
  gcloud projects add-iam-policy-binding $P --member="serviceAccount:$SA" --role="$r"
}
gcloud iam service-accounts keys create sa-key.json --iam-account=$SA --project $P
```
Add the key to GitHub → **Settings → Secrets and variables → Actions → New repository secret**,
name **`GCP_SA_KEY`**, value = full contents of `sa-key.json`, then delete the local file.

### Runtime env vars (separate from the pipeline)
`server/env.yaml` (gitignored) holds the live secrets. Apply / update them with:
```bash
npm run env:apply
# = gcloud run services update testmate-api --region us-central1 --env-vars-file env.yaml
```

### First deploy
Push to `main` so the pipeline builds + pushes the image. To create the service **with** env in
one shot (the app exits if it can't reach the DB, so env must be present on first boot):
```powershell
gcloud run deploy testmate-api --image gcr.io/testmate-f973c/testmate-api:latest `
  --project testmate-f973c --region us-central1 --allow-unauthenticated --env-vars-file env.yaml
```
After that, every push auto-deploys and env vars are preserved across revisions.

Notes:
- App listens on `$PORT` (Cloud Run sets 8080) — handled in `config/env.js`.
- In production `synchronize` is off; the schema is already on the DB (you manage migrations).
- Set `CORS_ORIGINS` in `env.yaml` to your deployed frontend origin(s), then `npm run env:apply`.

## Not yet implemented (next steps)
Attachments upload (multer + storage), the XLSX template download + 4-step import flow,
and a dashboard endpoint — all specced in `ai_agent_flow_backend.md` / `TestMate-Spec.docx`.
