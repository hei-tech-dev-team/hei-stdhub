# Operations — FOR_OPS

## Deployment Architecture

```
Frontend (Vercel) ─── HTTPS ───→ Backend (Render)
      │                                │
      │ /api/auth/* via Vercel proxy    │
      └────────────────────────────────┘
                                        │
                                   PostgreSQL (Neon, Frankfurt — #144)
                                        │
                                   Cloudinary (file storage)
```

- **Frontend**: Vercel, SPA rewrite all routes to `/index.html`
- **Auth proxy**: Vercel function `frontend/api/auth/[...path].js`, same-origin `/api/auth/*` → Render
- **Backend**: Render (free tier sleeps after inactivity, keep-alive ping by the `keep-alive.yml` workflow)
- **Database**: Neon PostgreSQL (`aws-eu-central-1`). The app uses the pooled URL (`-pooler` host); schema work uses the direct URL
- **File Storage**: Cloudinary (avatars, chat files, private report screenshots)
- **Push Notifications**: Web Push API (VAPID keys from the host environment in production — see `SECRET_ROTATION.md`)

The refresh cookie is host-only and scoped to `/api/auth`, so it is only sent to
the Vercel proxy. Business API calls and Socket.IO go directly to Render with
`Authorization: Bearer <access token>`. See `DOC_SESSIONS_GUIDE.md` for the full
session model.

---

## Environment Variables

> **Production:** secrets live in **Render → Environment** (runtime) and in
> **GitHub → Settings → Environments → Production** (CI/CD), never in a file.
> Rotation procedure: [`SECRET_ROTATION.md`](./SECRET_ROTATION.md).

### Backend (repository-root `.env`, loaded by `server.js`)

`backend/server.js` loads `../.env`. There is no `backend/.env` in the repo.

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `PORT` | No | `3001` | Server port |
| `DATABASE_URL` | **Yes** | — | PostgreSQL connection string |
| `JWT_SECRET` | **Yes** | — | JWT signing secret, at least 32 bytes in production (the server exits otherwise) |
| `JWT_ISSUER` | No | `hei-stdhub-api` | Expected `iss` claim |
| `JWT_AUDIENCE` | No | `hei-stdhub-web` | Expected `aud` claim |
| `ACCESS_TOKEN_TTL_SECONDS` | No | `900` | Access token lifetime (15 minutes) |
| `REFRESH_TOKEN_TTL_DAYS` | No | `30` | Absolute refresh-session lifetime |
| `REFRESH_REUSE_GRACE_SECONDS` | No | `15` | Multi-tab rotation grace window |
| `AUTH_CACHE_TTL_MS` | No | `15000` | Per-session user cache; `0` in tests |
| `MAX_SESSIONS_PER_USER` | No | `20` | Active sessions per user; `1000` in tests |
| `SESSION_RETENTION_DAYS` | No | `30` | Retention after expiry/revocation |
| `AUTH_PROXY_SECRET` | With proxy | — | Shared secret so Render trusts `X-Forwarded-For` from the Vercel proxy |
| `CLIENT_URL` | **Yes** | — | Frontend URL, main allowed CORS origin (localhost is allowed only outside production) |
| `CORS_ORIGINS` | No | — | Extra allowed origins, comma-separated |
| `NODE_ENV` | No | — | Set to `production` for prod |
| `DATA_KEY` | **Yes** | — | 32 random bytes in base64, encrypts personal data at rest. Never change it by hand (see `SECRET_ROTATION.md`) |
| `VAPID_PUBLIC_KEY` | **Yes** | — | Required in every environment (nothing is generated at runtime) — the server exits without it. Generate once with `npx web-push generate-vapid-keys` |
| `VAPID_PRIVATE_KEY` | **Yes** | — | Required in every environment |
| `CLOUDINARY_CLOUD_NAME` | No | — | Cloudinary cloud name |
| `CLOUDINARY_API_KEY` | No | — | Cloudinary API key |
| `CLOUDINARY_API_SECRET` | No | — | Cloudinary API secret |
| `NEON_API_KEY` | No | — | Neon key limited to the production project; enables the daily quota alert (see [Neon quota](#neon-quota)) |
| `NEON_PROJECT_ID` | No | — | Neon project the alert watches |
| `RENDER_GIT_COMMIT` | — | — | Set by Render itself; shown in the dev dashboard |
| `DB_POOL_MAX` | No | `25` | Max PostgreSQL connections in pool |
| `DB_IDLE_TIMEOUT` | No | `30000` | Close idle connections after ms |
| `DB_CONNECT_TIMEOUT` | No | `5000` | Connection timeout in ms |
| `REQUEST_TIMEOUT` | No | `30000` | HTTP request timeout in ms |
| `PUSH_CONCURRENCY` | No | `10` | Parallel push notifications per batch |
| `MAX_ONLINE_USERS` | No | `5000` | Max concurrent online users tracked |
| `SOCKET_PING_TIMEOUT` | No | `20000` | Socket.IO ping timeout (ms) |
| `SOCKET_PING_INTERVAL` | No | `25000` | Socket.IO ping interval (ms) |
| `SOCKET_MAX_BUFFER` | No | `1048576` | Max socket message size (bytes) |
| `SOCKET_DEFLATE_THRESHOLD` | No | `1024` | Min message size for compression (bytes) |

### Frontend (no committed `.env`)

The frontend only needs `VITE_API_URL`. It falls back to
`http://localhost:3001`; production sets it in the Vercel project settings.
For a local override, use `frontend/.env.local` (ignored by git).

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `VITE_API_URL` | No | `http://localhost:3001` | Backend API and Socket.IO URL |
| `VITE_AUTH_API_URL` | No | same-origin `/api/auth` in production | Optional auth base URL; development defaults to the local API |

### Vercel (auth proxy)

| Variable | Required | Description |
|----------|----------|-------------|
| `API_URL` | **Yes** | Render backend URL, without `/api` |
| `AUTH_PROXY_SECRET` | Recommended | Must match the Render value; lets the backend trust the forwarded client IP |
| `VITE_API_URL` | **Yes** | Render URL used by the frontend for API and Socket.IO |
| `VITE_AUTH_API_URL` | No | Leave empty to use the same-origin proxy |

---

## Setup Guide

> ⚠️ **Never run `backend/db/seed.dev.js` against production, and never run
> `backend/db/schema.sql` against a database that holds data.**
> `schema.sql` starts with `DROP SCHEMA public CASCADE` (full data loss) and `seed.dev.js`
> creates well-known accounts with the password `password`, including the hidden
> `DEV001` developer superuser. The first admin account is created by hand with
> a strong, unique password.

> 🔑 **`DATA_KEY` encrypts personal data** (names, emails, messages, suggestions,
> report descriptions/messages/internal notes, push subscriptions, session IPs).
> Generate it once (`openssl rand -base64 32`), store it in Render **and** in a
> password manager. Losing or changing it makes that data unreadable; there is
> no rotation yet.

### 1. Database (Neon)

Neon gives two connection strings for the same database (Console → Connect, or
`neon connection-string --project-id <id> [--pooled true]`):

- **Pooled** (`-pooler` in the host): the app's `DATABASE_URL` on Render.
- **Direct** (no `-pooler`): schema changes, `pg_dump` / `pg_restore`.

Keep `sslmode=require&channel_binding=require` in both. The backend turns
`sslmode` into TLS **with certificate verification** and enables SCRAM channel
binding (`backend/db/index.js`).

```bash
# Fresh, EMPTY database only — schema.sql drops every table first.
# Needs PostgreSQL 18 (uuidv7). It is the whole schema: the server creates nothing.
psql "$DATABASE_URL_DIRECT" -v ON_ERROR_STOP=1 -f backend/db/schema.sql
# Local/CI only (never production) — test accounts with password "password":
# node backend/db/seed.dev.js

# First admin account (password read from stdin, never in shell history).
# DATA_KEY must be the production one, or the account's email cannot be read.
cd backend && DATABASE_URL="$DATABASE_URL_DIRECT" DATA_KEY="..." npm run create-admin

# Developer accounts: same options with --ref DEV001. This is the only way to get
# one, 3 at most (MAX_DEV_ACCOUNTS). Every admin and developer is told in the app.
cd backend && DATABASE_URL="$DATABASE_URL_DIRECT" DATA_KEY="..." npm run create-dev
```

`admin_audit_log` is append-only: a trigger refuses UPDATE, DELETE and TRUNCATE. The
database owner can still remove the trigger, so the database password stays critical.
Every request by a developer that is not a GET is recorded as `dev.request`.

#### Upgrading an existing database (#186 Signal to dev)

Existing databases still have legacy `support_tickets`/`bug_reports`. Run the
two migrations in order on the direct connection, backing up first:

```bash
pg_dump "$DATABASE_URL_DIRECT" > backup_before_186.sql
# 1. Additive: creates report tables and copies legacy rows; old tables remain for rollback.
psql "$DATABASE_URL_DIRECT" -v ON_ERROR_STOP=1 -f backend/db/migrations/186-signal-to-dev.sql
# 2. Deploy the matching backend, verify migrated reports in the developer console, then:
psql "$DATABASE_URL_DIRECT" -v ON_ERROR_STOP=1 -f backend/db/migrations/186-drop-legacy-reports.sql
```

Do not run the cleanup migration before verifying the copy; it drops
`support_ticket_responses`, `support_tickets` and `bug_reports`.

Neon Free scales the compute to zero when idle: the keep-alive ping hits
`/api/health`, which never touches the database, so it does not keep the
compute awake.

### 2. Backend

```bash
cp .env.example .env  # from the repository root: server.js loads ../.env
cd backend
npm install
npm run dev           # Development with nodemon
# OR
npm start             # Production (via start.sh)
```

### 3. Frontend

```bash
cd frontend
# Optional local override: cp .env.example .env.local
npm install
npm run dev           # Development on port 5173
# OR
npm run build         # Production build → dist/
```

### 4. Vercel Deployment (Frontend)

```bash
cd frontend
npm run build
# Deploy dist/ to Vercel (auto-deploys from git)
# frontend/vercel.json handles SPA rewrites (except /api/*) and security headers.
# Its CSP lists the API origins (production and preproduction): change them together
# with VITE_API_URL / API_URL if an API moves.
```

**Preproduction** (#192) runs the `dev` branch, with its own data and secrets:

| | Production (`main`) | Preproduction (`dev`) |
|---|---|---|
| Site | hei-stdhub.vercel.app | preprod-stdhub-dev.vercel.app |
| API (Render) | stdhub-zcfb.onrender.com | hei-stdhub-preprod.onrender.com |
| Neon project | `hei-stdhub` | `hei-stdhub-preprod` |

On Vercel, `API_URL`, `VITE_API_URL` and `AUTH_PROXY_SECRET` have one value for Production and
another for Preview: every preview uses the preproduction API, never production. That API only
accepts calls from the `dev` site (`CLIENT_URL`), so other previews show the pages but cannot
sign in fully. Run a new migration on `hei-stdhub-preprod` before merging it into `dev`. Fake
data only.

Set **Root Directory** to `frontend` in the Vercel project settings. This is
required for the `api/auth/[...path].js` serverless function to be discovered.
Set `API_URL`, `AUTH_PROXY_SECRET` and `VITE_API_URL` in the Vercel dashboard.
The `/api/auth/*` function proxies to Render and keeps the refresh cookie
first-party; API and Socket.IO calls still go directly to Render.

### 5. Render Deployment (Backend)

```bash
# Deploy from git. Set all env vars in Render dashboard.
# Build command: npm install
# Start command: npm start
# Health check: /api/health
```

---

## Release to production

1. Run the new files of `backend/db/migrations/` on the production database (direct URL).
2. Merge `dev` into `main` with a merge commit. Vercel deploys the frontend at once.
3. When CI is green, the **CD** workflow waits: Actions → CD → Review deployments → Production →
   Approve and deploy. Reviewers are listed in Settings → Environments → Production.
4. CD calls the Render deploy hook, and Render deploys the latest commit of `main`.

Auto-Deploy is off on the production Render service, so without an approval the old API keeps
running behind the new frontend: approve soon after the merge. The preproduction service still
deploys `dev` by itself.

## Runbook

### Start / Stop

```bash
# Backend
cd backend && npm start          # Start (via start.sh)
pkill -f "node server.js"       # Stop

# Frontend (dev)
cd frontend && npm run dev       # Start on :5173
```

### Restart

```bash
pkill -f "node server.js" && cd backend && npm start
```

### Health Check

```bash
curl https://your-backend.com/api/health
# Expected: { "status": "ok", "time": "..." }
```

### Logs

```bash
# Backend stdout/stderr
cd backend && npm start 2>&1

# PostgreSQL logs
# Neon Console → Monitoring, or `neon inspect db <check>` (local: PostgreSQL logs)
```

### Keep-Alive

The scheduled workflow `.github/workflows/keep-alive.yml` pings `/api/health`.
Update the URL there if the Render service changes.

---

## Monitoring

| Signal | How | Threshold |
|--------|-----|-----------|
| Health check | `GET /api/health` | Must return 200 |
| Response time | APM / logs | < 1s |
| Database connections | `pg` pool | < 80% of max |
| Neon quota | Daily check, notifies the admins (see [Neon quota](#neon-quota)) | < 80% of compute and transfer |
| Disk space | `uploads/` and `private-uploads/` directories | < 80% full |
| SSL cert expiry | Monitor | > 30 days |

### Neon quota

Neon Free gives each project 100 CU-hours of compute and 5 GB of transfer a
month. Past either one the database **stops until the next period**: no data is
lost, but every request that needs it fails (SQLSTATE `53000`). An always-on
0.25 CU compute would reach the limit in about 17 days.

**Alert.** Every day at 9:00 (server time) the API reads the usage and notifies
every admin from 80%. Neon sends no such alert on the Free plan. To enable it,
create a key limited to the project (Neon Console → Organization settings → API
keys → Project-scoped) and set `NEON_API_KEY` and `NEON_PROJECT_ID` on Render.
This key can change the database: keep it on Render only, never in GitHub. The
check needs the API to be awake at that time.

**Close to the limit:** find what keeps the compute awake or transfers a lot,
with `neon inspect db calls` and `neon inspect db outliers`.

**Limit reached.** Either:
1. Neon Console → Billing → Change plan → **Launch**: the database is back at
   once. Launch is billed on usage and needs a card. Going back to Free
   afterwards resets the allowance.
2. Wait for the next period (date in Neon Console → Billing).

`pg_dump` fails too while the database is stopped: back up before the limit.

### Neon branches for PRs

`.github/workflows/neon-pr.yml` creates a database branch for each PR run, loads
`schema.sql` and the test accounts, runs the login and session tests through the
pooler, then deletes the branch (it also expires by itself after one hour). It
uses the separate `hei-stdhub-ci` project, which holds no production data:

- `NEON_CI_PROJECT_ID` (repository variable) and `NEON_CI_API_KEY` (repository
  secret, limited to that project).
- PRs from forks and Dependabot have no access to the secret and skip the job.

### Key Metrics
- **Login failures**: Check `401` rate on `/api/auth/login`
- **Rate limiting**: `429` responses = too many attempts
- **Push notification failures**: `410`/`404` errors (auto-cleaned from DB)

---

## Backup & Recovery

### Database

The **Backup** workflow (`.github/workflows/backup.yml`) dumps the production database every night
at about 02:17 UTC, encrypts it with a public key and sends it to a Cloudflare R2 bucket, on an
account separate from production. Backups are kept 30 days. GitHub emails a failed run, and
disables scheduled workflows after 60 days without activity in the repository.

- **RPO** (data lost at worst): 24 hours. **RTO** (time to be back): about 1 hour.
- A restore needs two secrets that must be in a password manager, **outside** GitHub, Render and
  Neon: the backup private key, and `DATA_KEY` (names, emails and messages stay encrypted without it).

#### Setup (once)

1. Cloudflare R2: private bucket `hei-stdhub-backups`. In its settings, add an object lifecycle rule
   that deletes after 30 days, and a bucket lock rule of 29 days, so a stolen token cannot erase
   the backups. Create an API token "Object Read & Write" limited to this bucket.
2. Key pair, with a passphrase:
   ```bash
   gpg --quick-generate-key "hei-stdhub-backup" rsa4096 encrypt never
   gpg --armor --export hei-stdhub-backup                 # public, for GitHub
   gpg --armor --export-secret-keys hei-stdhub-backup     # private, for the password manager only
   ```
3. Read-only database role, on the production database (`\password` asks for the password):
   ```sql
   CREATE ROLE backup LOGIN;
   \password backup
   GRANT pg_read_all_data TO backup;
   ```
4. GitHub, Settings → Environments → `Backup`, limited to the `main` branch, without reviewers:
   - secrets `BACKUP_DATABASE_URL` (direct URL with the `backup` role), `R2_ENDPOINT`
     (`https://<account id>.r2.cloudflarestorage.com`), `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`;
   - variables `BACKUP_PUBLIC_KEY`, `R2_BUCKET`.
5. Actions → Backup → Run workflow, then do the restore below once.

#### Restore (test it once per term)

Always into a **new, empty** Neon database or project, never over production:

```bash
# File downloaded from the R2 dashboard
gpg --decrypt 2027-01-31T0217Z.dump.gpg > db.dump
pg_restore --no-owner --no-acl --exit-on-error --single-transaction -d "$NEW_DATABASE_URL_DIRECT" db.dump
rm db.dump
psql "$NEW_DATABASE_URL_DIRECT" -c "SELECT COUNT(*), MAX(created_at) FROM users"
```

After a real loss, point `DATABASE_URL` on Render to the new database, with the same `DATA_KEY`.

### File Storage
- **Cloudinary**: Assets stored in Cloudinary folders, including private report screenshots (`hei-stdhub-private/reports/`, served only via short-lived signed URLs). No local backup needed.
- **Local uploads**: `backend/uploads/` (public avatars/chat) and `backend/private-uploads/` (report screenshots) — include in periodic backups if needed. In production `CLOUDINARY_*` should be configured so Render's ephemeral disk is not used for uploads.

---

## Version Bumping

```bash
# Run from root
npm run release:patch   # 1.9.0 → 1.9.1
npm run release:minor   # 1.9.0 → 1.10.0
npm run release:major   # 1.9.0 → 2.0.0
```

Updates both `backend/package.json` and `frontend/package.json` simultaneously.

---

## Secret Rotation

Every credential that was ever committed is listed in
[`SECRET_ROTATION.md`](./SECRET_ROTATION.md), with the provider steps and the
verification checklist. Rotate **before** purging git history (#130): rotation
protects users, history purging only removes copies.

The backend refuses to start with `NODE_ENV=production` while a known leaked
value is still configured. If it logs `Refusing to start`, a variable in Render
still has its old value — rotate it, do not bypass the guard.

---

## Security Checklist

- [ ] `JWT_SECRET` is a strong random value of at least 32 bytes, stored in Render
- [ ] `DATABASE_URL` is the Neon **pooled** URL with `sslmode=require` (TLS verified by the backend)
- [ ] CORS `origin` is restricted in production
- [ ] Rate limiting enabled on auth routes
- [ ] Passwords are bcrypt hashed (salt rounds: 10)
- [ ] SQL uses parameterized queries (`$1`, `$2`)
- [ ] XSS: chat messages sanitized client-side with DOMPurify
- [ ] Access token expires in 15 minutes and is kept in memory
- [ ] Refresh cookie is `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/api/auth`
- [ ] Every admin and developer has turned on their second factor and stored the recovery codes
- [ ] `DATA_KEY` set on Render and backed up outside it
- [ ] `AUTH_PROXY_SECRET` matches between Vercel and Render
- [ ] Password reset tokens: keyed HMAC (`DATA_KEY`), 1-hour expiry, single-use
- [ ] No secrets in client-side code
- [ ] `.env` files are ignored and none are tracked by git
- [ ] `frontend/.env` does not exist; `VITE_API_URL` is set in Vercel
- [ ] `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` set in the Render environment (the server refuses to start in production without them)
- [ ] Every value in `docs/SECRET_ROTATION.md` has been rotated or revoked

---

## Troubleshooting

### "Token manquant" errors
→ Check `Authorization: Bearer <token>` header is being sent
→ Access tokens live in memory only; reload the page or log in again
→ Refresh failures return 401 and clear the local session

### The page reloads and the user is logged out
→ Check that `hei_csrf` exists in `localStorage`
→ Check that the `hei_refresh` cookie is present on `/api/auth`
→ In production, `Secure` requires HTTPS and the cookie must come from the Vercel proxy
→ Check `AUTH_PROXY_SECRET` and `API_URL` on Vercel

### Lost phone (second factor)
→ With a recovery code: log in, then Profile → "Changer de téléphone"
→ Without one: check the person's identity first, then remove their second factor
  from a computer with database access (`DATA_KEY` must be the production one):

```bash
cd backend && DATABASE_URL="$DATABASE_URL_DIRECT" DATA_KEY="..." npm run reset-2fa -- --ref ADMIN001
```

A developer can do the same from the admin page (key button), except for their own account.

It closes their sessions and is recorded in `admin_audit_log`. They log in with
their password and enroll again.

### "Code d'invitation invalide ou expiré"
→ Invitation codes expire after 7 days
→ `use_count` may have reached `max_uses`
→ Generate a new code from the admin panel

### CORS errors
→ `CLIENT_URL` must match the frontend origin exactly
→ Check `origin` in `cors()` config in `server.js`

### Socket.IO not connecting
→ Verify `VITE_API_URL` is correct
→ Check CORS config on server
→ Access token must be valid (socket authenticates via `handshake.auth.token`)
→ Expired access tokens trigger `auth:expired`; the client refreshes and reconnects

### Socket.IO connection refused (401)
→ The in-memory access token is missing or expired
→ Refresh or log in again; tokens are no longer stored in `localStorage`
→ A revoked session disconnects the socket and redirects to `/login`

### Random logouts while using multiple tabs
→ Check `REFRESH_REUSE_GRACE_SECONDS` (default 15)
→ A refresh token reused outside the grace window revokes the session by design
→ Inspect `sessions.revoked_reason='reuse'`

### Push notifications not working
→ Service worker must be registered
→ Browser must support Push API
→ VAPID keys must come from the host environment in production; after a key rotation every device must re-subscribe ([`SECRET_ROTATION.md`](./SECRET_ROTATION.md))

### Email not sending
Password reset uses push notifications, not email. No SMTP/Resend configuration needed for the reset flow.
