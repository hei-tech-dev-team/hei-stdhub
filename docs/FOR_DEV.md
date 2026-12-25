# HEI STDhub v2 — FOR_DEV

> See also:
> - `FOR_BACK_DEV.md` — Backend code documentation
> - `FOR_FRONT_DEV.md` — Frontend code documentation
> - `FOR_OPS.md` — Operations, deployment, environment variables
> - `DOC_SESSIONS_GUIDE.md` — Sessions, tokens, revocation and auth deployment
> - `FOR_QA.md` — Testing, QA checklist
> - `FOR_CONTRIBUTING.md` — Contribution guidelines, code style, Git workflow
> - `ALL_ABOUT_API.md` — API reference with concepts explained

## Project Overview

Full-stack web platform for **HEI Madagascar** (school). Students browse course materials, submit homework, chat in real-time, submit suggestions to BDE. Teachers publish materials. BDE manages suggestions via Kanban. Admin manages users, invitations, announcements, and seasonal operations.

---

## Tech Stack

### Frontend
- React 19, Vite 7, Tailwind CSS 3, React Router 7
- Socket.IO Client 4 (real-time chat & BDE sync)
- Font Awesome 7, Lucide React (icons)
- jsPDF 4 (PDF reports)
- DOMPurify (XSS sanitization)
- Axios (HTTP with auth interceptor)
- emoji-picker-react
- @vercel/analytics

### Backend
- Express 5, Socket.IO 4, PostgreSQL (pg)
- JWT (jsonwebtoken + bcryptjs)
- Cloudinary + Multer (file uploads)
- express-rate-limit, web-push, compression, cors
- jsPDF (server-side PDF generation)

### Testing
- Backend: Mocha + Chai + Supertest
- Frontend: Mocha + Chai
- E2E: Playwright (Chromium)

### Deployment
- Frontend: Vercel (SPA rewrites and security headers in frontend/vercel.json)
- Backend: Render (keep-alive ping by the `keep-alive.yml` workflow)

---

## Project Structure

```
hei-stdhub-v2/
├── package.json                         # Root scripts
├── README.md
├── .env.example                         # Local backend env template (never commit .env)
├── docs/
│   ├── ALL_ABOUT_API.md                 # API concepts & reference
│   ├── FOR_DEV.md                       # This file
│   ├── FOR_BACK_DEV.md                  # Backend code documentation
│   ├── FOR_FRONT_DEV.md                 # Frontend code documentation
│   ├── FOR_OPS.md                       # Operations & deployment
│   ├── FOR_QA.md                        # Testing & QA
│   ├── DOC_SESSIONS_GUIDE.md            # Auth sessions, tokens and proxy deployment
│   ├── FOR_CONTRIBUTING.md              # Contribution guidelines
│   ├── SECRET_ROTATION.md               # Incident runbook for leaked credentials
│   └── EMAIL_SETUP.md                   # Email configuration
├── e2e/                                 # Playwright end-to-end suite (CI activates when config exists)
│   ├── playwright.config.js
│   ├── global-setup.js
│   └── tests/reports.spec.js
├── backend/
│   ├── package.json
│   ├── server.js                        # Entry point: Express, Socket.IO, rate limiting, VAPID, schema migrations
│   ├── start.sh                         # Production startup script
│   ├── .mocharc.json
│   ├── db/
│   │   ├── index.js                     # PostgreSQL pool
│   │   ├── schema.sql                   # The whole schema, PostgreSQL 18 (drops everything first)
│   │   ├── migrations/
│   │   │   ├── 186-signal-to-dev.sql    # Additive report migration + legacy data copy
│   │   │   └── 186-drop-legacy-reports.sql
│   │   └── seed.dev.js                  # Local/CI test accounts — never production
│   ├── config/
│   │   └── auth.js                      # Token TTLs, cookie options, issuer/audience, session limits
│   ├── middleware/
│   │   ├── auth.js                      # Access token + session verification
│   │   ├── clientIp.js                  # Trusted proxy client IP
│   │   ├── requestId.js                 # X-Request-Id response correlation id
│   │   └── profanity.js                 # Profanity filter (EN/FR/MG/leetspeak)
│   ├── routes/
│   │   ├── auth.js                      # 18 endpoints — register, login, refresh, sessions, password reset, profile, avatar
│   │   ├── admin.js                     # 12 endpoints — users, invitations, stats, class upgrade
│   │   ├── supports.js                  # 3 endpoints — external links CRUD
│   │   ├── messages.js                  # 14 endpoints — chat, search, upload, favorites, seen, unread
│   │   ├── suggestions.js               # 5 endpoints — submit, list, patch, confirm, report
│   │   ├── reports.js                   # 7 endpoints — reporter reports, private screenshots, replies
│   │   ├── devReports.js                # 7 endpoints — developer inbox and triage
│   │   ├── push.js                      # 5 endpoints — subscribe, unsubscribe, notifications
│   │   └── pings.js                     # 4 endpoints — send, list, accept, refuse
│   ├── services/
│   │   ├── tokenAuth.js                 # HS256 access tokens with session binding
│   │   ├── sessionService.js            # Refresh rotation, revocation, cache, purge
│   │   ├── sessionCleanupJob.js         # Daily purge of expired or old revoked sessions
│   │   ├── notificationService.js       # Web Push notification sender (batched, concurrency 10)
│   │   ├── reportService.js             # Report DTOs, transitions, notifications
│   │   └── suggestionPdf.js            # PDF report generator (jsPDF, navy/gold)
│   ├── test/                            # Backend test files
│   ├── uploads/                         # Local public file storage fallback (avatars, chat)
│   └── private-uploads/                 # Local private report screenshots (gitignored)
├── frontend/
│   ├── package.json
│   ├── vite.config.js
│   ├── tailwind.config.js
│   ├── vercel.json
│   ├── postcss.config.js
│   ├── eslint.config.js
│   ├── index.html
│   ├── api/
│   │   └── auth/
│   │       └── [...path].js              # Vercel auth proxy to Render
│   ├── public/
│   │   ├── manifest.json                # PWA manifest
│   │   └── logo*.png
│   └── src/
│       ├── sw.js                        # Workbox service worker (precache, offline, push)
│       ├── main.jsx                     # React entry + SW registration + push notification fetch
│       ├── App.jsx                      # Router with route guards
│       ├── index.css                    # Tailwind + custom styles
│       ├── api/
│       │   ├── axios.js                 # Axios instance + Bearer/401 handling
│       │   ├── authApi.js               # /api/auth client with cookie + CSRF
│       │   ├── session.js               # Single-flight refresh and auth responses
│       │   └── tokenStore.js            # In-memory access token + CSRF storage
│       ├── context/
│       │   └── AuthContext.jsx           # Auth provider
│       ├── socket.js                    # Socket.IO client singleton
│       ├── push.js                      # Push subscription helpers
│       ├── utils/
│       │   ├── roleFilter.js            # Role expansion, registration helpers
│       │   ├── lastError.js             # Remembers X-Request-Id of the last failed request
│       │   ├── reportContext.js         # Whitelisted/sanitized report context builder
│       │   ├── reportUi.js              # Report labels, status steps, date formatting
│       │   └── shake.js                 # Shake-to-report preference, permission and detector
│       ├── assets/
│       │   └── logos.js                 # Logo URLs
│       ├── pages/                       # Page components (including reports and dev console)
│       └── components/                  # Reusable components
│           ├── layout/                  # Sidebar, Navbar
│           ├── reports/                 # ReportEntryPoints, ReportSettingsCard, AuthedImage
│           ├── chat/                    # ChatLayout, ContactList, MessagePanel, useLongPress
│           ├── archives/                # ArchiveGrid, ArchiveCard
│           ├── td/                      # StudentUpload, TeacherInbox
│           └── ui/                      # Avatar, Badge, OnboardingModal, GlassDomeLogo, etc.
```

---

## Frontend Pages

| Route | Page | Access | Description |
|-------|------|--------|-------------|
| `/login` | LoginPage | Public | Single-field login (ref or code) + password |
| `/register` | RegisterPage | Public | Two-step: invite code + form (role-based fields) |
| `/forgot-password` | ForgotPasswordPage | Public | Email input → 6-char code via push → new password |
| `/reset-password` | ResetPasswordPage | Public | Token + new password form |
| `/` | HomePage | Protected | Role-based |
| `/archives` | ArchivesPage | Protected | Course materials by UE with support links |
| `/chat` | ChatPage | Protected | Real-time chat (global + private) |
| `/suggestions` | SuggestionPage | Protected | Submit anonymous suggestion to BDE |
| `/bde` | BDEPage | BDE only | Kanban for suggestion triage |
| `/admin` | AdminPage | Admin only | Users, invitations, stats, seasonal forms |
| `/profile` | ProfilePage | Protected | Avatar, pseudo, password |
| `/profile/:ref` | UserProfilePage | Protected | View any user's public profile |
| `/reports` | ReportsPage | Protected | "Mes signalements" list with status |
| `/reports/new` | NewReportPage | Protected | File a problem: category, description, up to 3 screenshots, context preview |
| `/reports/:id` | ReportDetailPage | Protected | Reporter timeline and thread with the dev team |
| `/dev/reports` | DevReportsPage | DevReportRoute (`report:manage`) | Developer inbox with filters |
| `/dev/reports/:id` | DevReportsPage | DevReportRoute (`report:manage`) | Developer report detail and triage |
| `/dev/moderation` | DevModerationPage | DevModerationRoute (`content:moderate`) | Remove a post or a global chat message |
| `/dev/site` | DevSitePage | DevSiteRoute (`site:manage`) | Announcement and maintenance mode |
| `/dev/status` | DevStatusPage | DevStatusRoute (`system:read`) | State of the API, database and quotas |
| `/dev/users`, `/dev/users/:id` | DevUsersPage | DevUsersRoute (`user:sessions`) | Find a member, see and close their sessions |
| `/dev/security` | DevSecurityPage | DevAuditRoute (`audit:read`) | Failed logins, locks, new devices, rate limits |
| `/dev/audit` | DevAuditPage | DevAuditRoute (`audit:read`) | Audit log with filters and CSV export |
| `/ping-box` | PingBoxPage | Protected | Manage incoming/outgoing pings |
| `/std-news` | STDnewsPage | Protected | Announcements feed with reactions |

---

## Database Schema

### Enums
- `user_role`: `student`, `teacher`, `admin`, `bde`, `developer`

### Valid UE Codes
WEB1, WEB2, WEB3, PROG1, PROG2-POO, PROG2-API, PROG3, PROG4, PROG5, SYS1, SYS2, SYS3, DONNEES1, DONNEES2, THEORIE1-P1, THEORIE1-P2, MGT2, IA1, MOB1, SECU1, SECU2

### Groups (`groupe`)
- Removed: the `groupe` column and the group letter input are gone.

### Seed Data (local/CI only)
- `node backend/db/seed.dev.js` creates test accounts (`ADMIN001`, `STD25001`, `PROF001`, `DEV001`) with fixed UUIDs for local development and the test suite. **Never run it against production.**
- Invitation codes are generated from the admin panel (student/teacher only, 7-day expiry)

---

## Authentication Flow

1. **Registration**: Valid invitation code required (generated by admin, 7-day expiry). Code verified via `POST /api/auth/verify-invite`; the code alone decides the role (student/teacher) — a contradicting role in the body returns 403. The code is consumed in the same transaction as the user INSERT. Admin can also register users directly from the admin panel.
2. **Login**: Single identifier field + `password`. The server trims/uppercases it, checks the `STD…`/`PROF…`/`ADMIN…`/`DEV…` format (400 otherwise), runs a dummy bcrypt compare for unknown refs and always returns the same 401 message ("Référence ou mot de passe incorrect.") to prevent account enumeration. Returns a short access token, a CSRF token, user data and a refresh cookie.
3. **Session tokens**: The access token is a 15-minute HS256 JWT containing only `sub`, `sid`, `tv`, `iss` and `aud`. It is kept in memory and sent as `Bearer <token>`. The refresh token is a random secret stored hashed in `sessions`, sent as an `HttpOnly; Secure; SameSite=Strict` cookie scoped to `/api/auth`, and rotated on every refresh with reuse detection. Roles and UEs are loaded from the database on each request, never read from the token.
4. **Auth Middleware**: Verifies the access token, checks the session and `token_version`, then attaches the database user to `req.user`.
5. **Frontend**: Access token in memory (`tokenStore.js`), CSRF token in `localStorage.hei_csrf`, no token or user object in `localStorage`. The axios interceptor adds the Bearer, refreshes once on 401 and retries. Socket.IO uses the same access token and reconnects after `auth:expired`.
6. **Rate Limiting**: Login/register: 3 req/15min. Forgot-password: 2 req/15min. Verify-code: 2 req/15min.
7. **Password Reset**: Push-based 6-char code flow. Email → receive code via push notification → verify code → receive reset token → set new password. Reset token: SHA-256 hash, 1-hour expiry, single-use. Resetting the password revokes every existing session.
8. **Session revocation**: Logout revokes the current session, logout-all revokes every session, and password change/reset, role change, email change and account deletion revoke the affected sessions. See `docs/DOC_SESSIONS_GUIDE.md`.

---

## Real-Time Features (Socket.IO) — Optimized for 1000+ users

- **Global Chat**: Broadcast via `message:global` event to all.
- **Private Chat**: Sent to `user:{userId}` room + echo to sender.
- **Online/Offline**: `user:join` / `user:leave` broadcast via `socket.broadcast.emit`. Tracked in `onlineUsers` Map (max 5000).
- **Seen Status**: `message:seen` event notifies sender via `io.to(user:{senderId})`.
- **Message Deletion**: `message:deleted` event broadcast with metadata.
- **Unread Counts**: `unread:update` event sent to sender after private message.
- **Typing Indicators**: `typing:started`/`typing:stopped` — global chat uses `socket.to("global-chat")`, private uses `io.to(user:{contactId})`.
- **Pings**: `ping:new`, `ping:accepted`, `ping:refused` events sent to affected user rooms.
- **Reports**: `report:updated` is emitted to each recipient's `user:<id>` room with only `{ reportId, kind }`; clients refetch over authenticated REST. No report content is sent through sockets or push payloads, and report events do not use the shared `developers` room.
- **BDE Sync**: BDE members join `bde` room. Drag-and-drop events scoped via `socket.to("bde")`.
- **Push Notifications**: Sent via `sendPushToUser` (private messages) or `sendPushToAll` (announcements) with concurrency control (10 parallel). Invalid subscriptions cleaned up on 410/404.
- **Connection Auth**: JWT verified via `socket.handshake.auth.token` on connection.
- **Performance**: `perMessageDeflate` compression (threshold: 1KB), `maxHttpBufferSize` (1MB), `connectionStateRecovery` (2 min window), `pingTimeout` (20s).
- **Reconnection**: Stale rooms cleaned on reconnect. `refreshSocket()` for token changes.

---

## Signal to dev (#186)

Unified user-to-developer reporting, replacing the legacy `support_tickets` and
`bug_reports` tables/routes.

- **Entry points**: Profile settings card ("Signaler un problème"), a global
  "…" menu available on every authenticated screen (`ReportEntryPoints`), and
  mobile shake-to-report. Shake uses DeviceMotion with threshold/cooldown,
  ignores editable targets, hidden tabs, and the report form itself, and opens
  a confirmation sheet.
  It is enabled by default where permission allows; preference is local per
  device (`localStorage`) and can be disabled from the Profile card. iOS motion
  permission is requested from an explicit user gesture.
- **Form**: categories `bug`, `account_login`, `security`, `content_not_loading`,
  `other`; description up to `LIMITS.description`; up to 3 screenshots uploaded
  through the secure #138 pipeline (private storage, authenticated blob display).
- **Context preview**: before sending, the form shows current route, app
  version (`__APP_VERSION__` from `frontend/package.json`), browser/OS, date,
  and last error id (`X-Request-Id` captured by the axios interceptor). Only
  these whitelisted fields are sent; query/hash, tokens, passwords and message
  content are never included.
- **Reporter pages**: `/reports` lists own reports; `/reports/:id` shows the
  timeline (`received → in_progress → resolved/closed`), description,
  screenshots, context, and a thread with the dev team. Closed reports cannot
  receive new replies.
- **Dev console**: `/api/dev/reports` and `/dev/reports` are developer-only
  (`report:manage`), including non-security reports. Admins have no access.
  Features: filters (status/category/priority/assignee), assign user, priority,
  internal notes, public reply (optional propagation to duplicates), duplicate
  merge, GitHub issue URL (validated/stored only, no sync), close for abuse.
- **Security reports**: automatically priority `high` (or `urgent`), visible
  only to developers, and security views are audited.
- **Notifications**: new reports/reporter replies notify developers; staff
  replies and status/merge changes notify each affected reporter. Both use push
  plus minimal socket events, then authenticated refetch.
- **Limits**: 5 reports/hour/user, 20 screenshot uploads/hour, 30 reporter
  messages/hour, field lengths from `shared/limits.js`. Legacy data is migrated
  by the two-phase SQL files in `backend/db/migrations/`.

---

## File Storage

- **Avatars**: Cloudinary `hei-stdhub/avatars` folder, 200x200 crop (local fallback: `backend/uploads/avatars/`). Images only, max 5MB.
- **Chat files**: Cloudinary `hei-stdhub/chat` folder (local fallback: `backend/uploads/chat/`). Max 10MB. Supports docs, images, code files.
- **Report screenshots**: private Cloudinary assets (`hei-stdhub-private/reports/`) or `backend/private-uploads/reports/` locally, max 3 images x 10MB. Served only through `GET /api/reports/attachments/:id` (owner or developer), never via public `/uploads`. Unlinked drafts expire after 24h and are purged by `messagePurgeJob`.
- **All uploads** go through `services/storage.js`: content checked against its magic bytes, images re-encoded with `sharp` (EXIF/GPS removed), 100MB per user per 24h. In production without Cloudinary, public uploads answer 503.

---

## Environment Variables

### Backend (repository-root `.env`)

`backend/server.js` loads `../.env`. Never commit it; production values live in
Render, and the rotation procedure is in `SECRET_ROTATION.md`.

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| PORT | No | 3001 | Server port |
| DATABASE_URL | **Yes** | — | PostgreSQL connection string |
| JWT_SECRET | **Yes** | — | JWT signing secret |
| CLIENT_URL | **Yes** | — | Frontend URL for CORS |
| NODE_ENV | No | — | Set to `production` for prod |
| VAPID_PUBLIC_KEY | Yes | — | VAPID public key (`node scripts/rotate-secrets.js`) |
| VAPID_PRIVATE_KEY | Yes | — | VAPID private key |
| CLOUDINARY_* | No | — | Cloudinary config (3 vars) |
| DB_POOL_MAX | No | 25 | Max pool connections |
| DB_IDLE_TIMEOUT | No | 30000 | Idle connection timeout |
| DB_CONNECT_TIMEOUT | No | 5000 | Connection timeout |
| REQUEST_TIMEOUT | No | 30000 | HTTP request timeout |
| PUSH_CONCURRENCY | No | 10 | Parallel push notifications |
| MAX_ONLINE_USERS | No | 5000 | Max tracked online users |
| SOCKET_* | No | various | Socket.IO tuning knobs |

### Frontend (no committed `.env`)

Only `VITE_API_URL` is needed. It defaults to `http://localhost:3001`; use
`frontend/.env.local` for a local override and set it in Vercel for production.

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| VITE_API_URL | No | http://localhost:3001 | Backend API URL |

---

## Running the Project

### Development
```bash
# Backend (port 3001)
cd backend && npm install && npm run dev

# Frontend (port 5173)
cd frontend && npm install && npm run dev

# Database (local, PostgreSQL 18): psql -f backend/db/schema.sql, then node backend/db/seed.dev.js
```

### Production
```bash
# Frontend build (Vercel)
cd frontend && npm run build

# Backend start (Render)
cd backend && npm start
```

### Testing
```bash
cd backend && npm test    # Mocha/Chai/Supertest
cd frontend && npm test   # Mocha/Chai (utils + components)
cd frontend && npm run lint && npm run build

# E2E: requires PostgreSQL schema + seed, backend/frontend deps and Chromium
npm ci --prefix e2e && npx --prefix e2e playwright install chromium
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f backend/db/schema.sql
node backend/db/seed.dev.js
npm test --prefix e2e
```

The Playwright config starts the backend and Vite dev server itself (ports
3001 and 5173 by default; override with `E2E_BACKEND_PORT` and
`E2E_FRONTEND_PORT` if already in use). It refuses to run when
`NODE_ENV=production` and resets the seed accounts used by the report scenario.

### Version Bumping
```bash
npm run release:patch   # 1.9.0 -> 1.9.1
npm run release:minor   # 1.9.0 -> 1.10.0
npm run release:major   # 1.9.0 -> 2.0.0
```

---

## Key Implementation Details

### PWA
- Workbox service worker (`src/sw.js`, `injectManifest`) precaches the hashed app shell and serves a cached SPA shell for offline navigations; API responses are never cached.
- Static assets use conservative runtime strategies; authenticated/sensitive responses are excluded from caching.
- Push notifications only open same-origin URLs (cross-origin, non-HTTP or malformed targets fall back to `/`).
- Service worker activation is handled by the SW itself; clients never send a `skip-waiting` message.
- Manifest: standalone display, portrait orientation, dedicated `any` and `maskable` icons at 192/512 px plus a 180x180 Apple touch icon.
- An install banner captures `beforeinstallprompt` (Chromium) and shows manual iOS Safari instructions; user dismissals are persisted locally.
- Login/register triggers push subscription.

### Styling
- Colors: Navy (`#001948`, `#0A1A33`), Gold (`#DFA408`, `#F2C94C`), Surface (`#F2F4F8`), Contact (`#D9DCE3`).
- Font: Quicksand only (single font across the app, auth included).
- Glassmorphism on chat and onboarding modal; auth pages use the shared `AuthShell` (flat navy/white split, gold accents).

### Admin Tabs
- Always visible: Utilisateurs, Invitations, Annonces, Nouveau étudiant (auto-generated STD ref), UEs (archive).

### BDE Workflow
1. Suggestions submitted (optionally anonymous) by students/teachers/admin.
2. BDE Kanban: 4 columns (Reçu, Accepté, À discuter, Refusé).
3. Drag-and-drop with mouse/touch, real-time sync via Socket.IO.
4. Refuse requires justification.
5. "Confirm & generate report" publishes an announcement signed "BDE" + generates PDF + archives the processed suggestions.

### Invitation Codes
- Format: `HEI-STD-XXXXXX` (student), `HEI-PROF-XXXXXX` (teacher)
- Expire: 7 days
- Configurable `max_uses` (default 1)
- Bulk generation: up to 1000 codes, batch INSERT of 100

### Validation Rules
- Student emails: `hei.*@gmail.com` (format `hei.prenom.nom.chiffre@gmail.com`)
- Student refs: `STD\d{5,}`
- Teacher refs: `PROF\d{3,}`
- Admin refs: `ADMIN\d{3,}`
- Messages: profanity filter on global chat
- Suggestions: profanity filter on title and content
- Reports: category/status/priority enums, description limit (`LIMITS.description`), 2000-char public replies, 3000-char internal notes, whitelisted context lengths, validated GitHub issue URL, per-user rate limits

### Security
- All SQL queries use parameterized placeholders (`$1`, `$2`) — no string interpolation
- Passwords bcrypt hashed (salt rounds: 10)
- Password reset tokens: SHA-256 hash, 1-hour expiry, single-use
- Chat content sanitized client-side with DOMPurify
- Profanity filter covers English, French, Malagasy, leetspeak
- Rate limiting on all auth-sensitive endpoints
- CORS restricted to known origins
- Request timeout (30s) prevents hanging connections

---

## Error Handling: `try/catch`

Every route handler follows this exact pattern:

```js
router.get("/example", auth, async (req, res) => {
  try {
    const { rows } = await db.query("SELECT * FROM table WHERE id=$1", [id]);
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});
```

Frontend API calls also use try/catch to handle failures gracefully:

```js
try {
  const { data } = await api.post("/messages", payload);
} catch (err) {
  setError(err.response?.data?.error || "Erreur.");
}
```
