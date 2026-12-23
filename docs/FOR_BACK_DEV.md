# Backend — FOR_BACK_DEV

## Structure

```
backend/
├── server.js                 # Express entry, Socket.IO, rate limiting, VAPID, schema migrations
├── start.sh                  # Production startup
├── db/
│   ├── index.js              # PostgreSQL pool (max: 25)
│   ├── schema.sql            # The whole schema, PostgreSQL 18 (destructive: drops everything first)
│   └── seed.dev.js           # Local/CI test accounts — never production
├── config/
│   └── auth.js               # Token TTLs, cookie options, issuer/audience, session limits
├── middleware/
│   ├── auth.js               # Access token + session verification
│   ├── clientIp.js           # Trusts X-Forwarded-For only through the auth proxy
│   └── requestId.js          # Adds X-Request-Id to every response for error correlation
├── routes/
│   ├── auth.js               # 18 endpoints — register, login, refresh, logout, logout-all, sessions, forgot-password, verify-code, reset-password, me, profile, password, avatar, verify-invite, user/:ref
│   ├── admin.js              # 12 endpoints — stats, next-pseudo, users (list, role, email, delete, role-upgrade, ues), invitations (CRUD + bulk)
│   ├── supports.js           # 3 endpoints — list by UE, create, delete (teacher/admin)
│   ├── messages.js           # 14 endpoints — search, contacts, global, private, send, seen, upload, unread, global/read, delete, favorites (list/add/remove)
│   ├── suggestions.js        # 6 endpoints — submit, list (BDE), patch status, reveal author (dev), confirm (announcement), report (PDF)
│   ├── reports.js            # 7 endpoints — reporter submissions, private screenshots, timeline, replies
│   ├── devReports.js         # 7 endpoints — developer inbox, triage, replies, internal notes, duplicate merge
│   ├── push.js               # 5 endpoints — subscribe, unsubscribe, list notifications, mark read, unread count
│   └── pings.js              # 4 endpoints — send, list, accept, refuse
├── services/
│   ├── tokenAuth.js          # HS256 access tokens with issuer/audience + session binding
│   ├── sessionService.js     # Refresh rotation, revocation, cache, purge, socket disconnects
│   ├── sessionCleanupJob.js  # Daily purge of expired or old revoked sessions
│   ├── notificationService.js # Web Push sender (batched concurrency, cleanup invalid subs)
│   ├── reportService.js      # Report decryption/DTOs, status rules, developer/reporter notifications
│   └── suggestionPdf.js      # PDF report (jsPDF, navy/gold branding, summary cards)
├── test/                     # Backend test files
├── uploads/                  # Local public file storage (avatars, chat)
└── private-uploads/          # Local private report screenshots (gitignored)
```

---

## `server.js` — Entry Point

### Configuration check
```js
@function validateConfig (services/config.js)
@description Exits at startup when DATABASE_URL, JWT_SECRET, CLIENT_URL, VAPID_PUBLIC_KEY or VAPID_PRIVATE_KEY is missing, or when JWT_SECRET is shorter than 32 bytes in production
@side-effects None: nothing is generated or written to disk, keys come from the environment only (generate a pair with `node scripts/rotate-secrets.js`, see docs/SECRET_ROTATION.md)
```

### Rate Limiters
| Limiter | windowMs | max (prod) | Applied to |
|---------|----------|-----------|------------|
| `loginLimiter` | 15 min | 3 | `/api/auth/login`, `/api/auth/register`, `/api/auth/reset-password` |
| `generalLimiter` | 15 min | 50 | All `/api/*` GET requests |
| `writeLimiter` | 15 min | 15 | All `/api/*` POST/PUT/PATCH/DELETE |
| `forgotPasswordLimiter` | 15 min | 2 | `POST /auth/forgot-password` |
| `verifyCodeLimiter` | 15 min | 2 | `POST /auth/forgot-password/verify-code` |
| `resetPasswordLimiter` | 15 min | 3 | `POST /auth/reset-password` |

### Socket.IO Configuration
```js
@config pingTimeout: 20000ms (env SOCKET_PING_TIMEOUT)
@config pingInterval: 25000ms (env SOCKET_PING_INTERVAL)
@config maxHttpBufferSize: 1MB (env SOCKET_MAX_BUFFER)
@config perMessageDeflate threshold: 1KB (env SOCKET_DEFLATE_THRESHOLD)
@config connectionStateRecovery: 2min window
```

### Socket.IO Event Handlers
```js
@event connection → user:join → message:global/private → message:seen → typing:started/stopped → bde:join, drag-*, update → ping:new (emitted from pings route) → disconnect
```

### Schema Migrations (auto-run on startup)
Creates tables if not exist: `sessions`, `password_reset_tokens`, `push_subscriptions`, `push_notifications`, `global_chat_read`, `pings`, `chat_favorites`.

### Request correlation (#186)
`middleware/requestId.js` runs before `clientIp` and sets `X-Request-Id` on every response (also exposed through CORS). The frontend stores the header of the last failed API call (`utils/lastError.js`) and attaches it to report context as `last_error_id`; unhandled errors log the same id.

---

## `middleware/auth.js` — Authentication

```js
@function auth
@description Reads the Bearer token, verifies HS256 + issuer/audience + session binding, then loads the current user (role, pseudo, UEs) from the database and attaches it to req.user
@status 401 - Token manquant / Token invalide
```

---

## Sessions et authentification

- `config/auth.js` centralise `ACCESS_TOKEN_TTL_SECONDS`, `REFRESH_TOKEN_TTL_DAYS`, `REFRESH_REUSE_GRACE_SECONDS`, `AUTH_CACHE_TTL_MS`, `MAX_SESSIONS_PER_USER`, `SESSION_RETENTION_DAYS`, le nom du cookie et les claims `iss`/`aud`.
- `services/tokenAuth.js` signe et vérifie l'access token (HS256 imposé, `sub`/`sid`/`tv`/`iss`/`aud`) puis vérifie que la session existe, n'est pas révoquée et que `token_version` correspond.
- `services/sessionService.js` crée les sessions, fait tourner le refresh token avec détection de réutilisation et 15 s de grâce, révoque par session ou par utilisateur, tient un cache de 15 s et coupe les sockets concernées.
- `services/sessionCleanupJob.js` purge chaque jour à 03:30 les sessions expirées ou révoquées depuis plus de `SESSION_RETENTION_DAYS`.
- `middleware/clientIp.js` ne lit `X-Forwarded-For` que si le proxy Vercel présente `AUTH_PROXY_SECRET`.
- Détails complets, endpoints et exploitation : `docs/DOC_SESSIONS_GUIDE.md`.

---

## `middleware/profanity.js` — Profanity Filter

```js
@function containsProfanity
@param {string} text - Text to check
@returns {boolean} true if text contains profanity (EN, FR, MG, leetspeak + regex patterns)
@applied-to Global messages, suggestion titles/content, announcement content
```

---

## `routes/auth.js` — Authentication Routes (18 endpoints)

### Helpers
```js
@function capitalize(str) - Capitalizes each word, rest lowercased
@function signAccessToken(user) - HS256 JWT { sid, tv } with sub/iss/aud, expiresIn: ACCESS_TOKEN_TTL_SECONDS
@function hashResetToken(token) - SHA-256 hex digest
@function generateResetCode() - 6-char alphanumeric (A-Z, 2-9, no 0/O/1/I)
@function tryGetAdminFromToken(req) - Tries to extract admin from JWT (for admin-registered users)
@function issueSession(req, res, user, options) - Creates a session, sets the refresh cookie, returns access + CSRF tokens
```

### Routes
| Route | Auth | Input | Description |
|-------|------|-------|-------------|
| POST `/register` | No | `{ ref, nom, prenom, email, pseudo, password, inviteCode, ues? }` | Role comes from the invitation code (transaction: SELECT FOR UPDATE + consume + INSERT), validates ref/email/UEs per role, checks uniqueness (ref/email/pseudo), bcrypt hash, INSERT, emit `user:registered` |
| POST `/login` | No | `{ ref, password }` | Unified: uppercase + trim the identifier, validate `STD/PROF/ADMIN/DEV` format (400), dummy bcrypt compare to keep timing uniform, generic 401 "Référence ou mot de passe incorrect.", creates a session and returns access token + CSRF + user |
| POST `/refresh` | Cookie + CSRF | — | Rotates the refresh token and returns a new access token |
| POST `/logout` | Cookie + CSRF | — | Revokes the current session |
| POST `/logout-all` | Yes | — | Revokes every session of the user |
| GET `/sessions` | Yes | — | Lists active sessions with the current one flagged |
| DELETE `/sessions/:id` | Yes | — | Revokes one owned session |
| GET `/user/:ref` | Yes | — | Public profile by ref |
| POST `/forgot-password` | No | `{ email }` | Lookup user, invalidate old tokens, INSERT new 10min token, send 6-char code via push notification, always return generic response |
| POST `/forgot-password/verify-code` | No | `{ email, code }` | Verify 6-char code, mark used, issue reset token (1h) |
| GET `/reset-password/:token` | No | — | Verify token validity |
| POST `/reset-password` | No | `{ token, newPassword }` | Transaction: UPDATE password + mark token used |
| GET `/me` | Yes | — | Current user profile |
| POST `/verify-invite` | No | `{ code }` | Validate invitation code, return role |
| PATCH `/profile` | Yes | `{ pseudo }` | Check uniqueness, update |
| PATCH `/password` | Yes | `{ current, newPassword }` | Verify current, hash new, revoke other sessions, bump `token_version`, create a new session for this device |
| PATCH `/avatar` | Yes | `FormData{ avatar }` | Upload to Cloudinary (200x200 crop) or local disk, update URL |

---

## `routes/admin.js` — Admin Routes (10 endpoints)

### Helper
```js
@function generateInviteCode(role) - Returns "HEI-STD/PROF-XXXXXX"
```

### Routes
| Route | Input | Description |
|-------|-------|-------------|
| GET `/stats` | — | Parallel COUNT queries + GROUP BY role |
| GET `/users` | `?q=&role=&limit=&offset=` | Dynamic SQL with ILIKE + role filter, paginated (max 200) |
| PATCH `/users/:id/role` | `{ role }` | Validates against whitelist (student/teacher/admin/bde), revokes target sessions |
| PATCH `/users/:id/email` | `{ email }` | Validate email, update, revokes target sessions |
| DELETE `/users/:id` | — | Cannot delete self, sessions cascade |
| GET `/next-pseudo` | — | Get next sequential pseudo (new_userX) |
| POST `/invitations` | `{ role, max_uses? }` | Single code, student/teacher only, 7d expiry |
| POST `/invitations/bulk` | `{ role, count?, max_uses? }` | Up to 1000 codes, batch INSERT (100/batch) |
| GET `/invitations` | `?limit=&offset=` | Paginated list (max 200) |
| DELETE `/invitations/:id` | — | Hard delete |

---

### Course units
No year or level is stored (#177): WEB1, PROG1, SYS1, DONNEES1, THEORIE1-P1, THEORIE1-P2, WEB2, PROG2-POO, PROG2-API, SYS2, MGT1, DONNEES2, IA1, WEB3, PROG3, MGT2, PROG4, SYS3, MOB1, PROG5, SECU1, SECU2, plus the ones in `custom_ues`.

---

## Reports / Signalements (#186) — `routes/reports.js` & `routes/devReports.js`

Replaces the old `support_tickets` and `bug_reports` APIs. All report text
(`description`, public messages, internal notes) is encrypted at rest; titles
are encrypted too when a legacy migration supplies one.

### Permissions and privacy
- `report:create` / `report:read`: any authenticated user; handlers restrict
  reads and replies to `reporter_id = req.user.id`.
- `report:manage`: `developer` only. Admins have no report console access,
  including for non-security categories.
- Security reports (`category = 'security'`) are forced to `high` priority
  (or `urgent`) by API and database constraint, and every developer view writes
  `report.security.view` to `admin_audit_log`.
- Internal actions (triage, replies, notes, merges, security views) write to
  `admin_audit_log`. `report_events` holds only the reporter-visible timeline.
- Duplicate reports share a canonical root for developers, but each reporter
  only sees their own report/messages. Staff replies and status changes are
  copied/propagated to linked reporters; internal notes and other reporters'
  identities/messages are never returned. The dev group thread filters
  `copied_from_id IS NOT NULL` so copied staff replies are not shown twice.

### Reporter API (`/api/reports`)
| Method | Path | Input | Description |
|--------|------|-------|-------------|
| POST | `/attachments` | `FormData{ files[] }` (1–3 images) | Validate/clean through the #138 pipeline, store privately in `private-uploads/reports/`, create 24h draft rows |
| GET | `/attachments/:id` | — | Authenticated download; owner or developer only; `private, no-store` |
| DELETE | `/attachments/:id` | — | Delete own unlinked draft attachment |
| POST | `/` | `{ category, description, context?, attachment_ids? }` | Create report, attach drafts, record `created` event, notify developers |
| GET | `/` | `?status=&category=&limit=&offset=` | Paginated own reports with decrypted excerpts |
| GET | `/:id` | — | Own report detail: description, context, own messages, timeline events, attachments |
| POST | `/:id/messages` | `{ body }` | Reporter reply (blocked when closed); notifies developers |

- Categories: `bug`, `account_login`, `security`, `content_not_loading`, `other`.
- Context is rebuilt from a strict whitelist (`route`, `app_version`,
  `browser`, `os`, `time`, `last_error_id`); unknown fields are dropped,
  query/hash removed, UUIDs and `/user/:ref`, `/reset-password/:token` masked,
  and the server adds `received_at`.
- Rate limits per user: report creation 5/hour, attachment upload 20/hour,
  reporter messages 30/hour. Field lengths live in `shared/limits.js`.
- Upload validation and image re-encoding are shared with chat/avatars
  (`storage.reportImages()`, `savePrivateFile()`), but report files use
  `PRIVATE_UPLOAD_ROOT` (`backend/private-uploads/`) and are never served by
  `/uploads`. Cloudinary uses private assets + short-lived signed URLs.
  `messagePurgeJob` deletes expired unlinked drafts and their files.

### Developer API (`/api/dev/reports`)
`GET /` returns the canonical inbox (`duplicate_of_id IS NULL`) with status,
category, priority and assignee filters (`me`, `unassigned`, or a developer
UUID), ordered by priority then recent activity.

| Method | Path | Input | Description |
|--------|------|-------|-------------|
| GET | `/assignees` | — | Developer accounts available for assignment |
| GET | `/` | `?status=&category=&priority=&assignee=&limit=&offset=` | Filtered inbox with reporter and duplicate counts |
| GET | `/:id` | — | Report detail with duplicate-group messages, notes, events, attachments and duplicates (plus `canonical_id`); decrypts text |
| PATCH | `/:id` | `{ status?, priority?, assignee_id?, github_issue_url?, closed_reason? }` | Triage on canonical report; status propagates to duplicates; validates transitions and security priority |
| POST | `/:id/messages` | `{ body, include_linked? }` | Staff reply; optionally copies reply to all linked duplicates and notifies each reporter |
| POST | `/:id/notes` | `{ body }` | Internal note, never exposed to reporters |
| POST | `/:id/merge` | `{ canonical_id }` | Mark duplicate, copy public staff history/status, keep separate reporter threads, notify moved reporter |

- Statuses: `received → in_progress → resolved / closed` (also `resolved →
  in_progress`, `closed → in_progress`). `received → closed` is allowed for
  abuse handling with `closed_reason: 'abuse'`. Invalid transitions return 400.
- Priorities: `low`, `normal`, `high`, `urgent`; duplicates can only merge
  within the same security/non-security class.
- `github_issue_url` is validated as a `https://github.com/<owner>/<repo>/issues/<n>`
  URL and stored only (no GitHub sync in v1).
- Notifications: push + `report:updated` socket event on each user's own
  `user:<id>` room, carrying only `{ reportId, kind }` — no report content.
  Report events are not emitted to the shared `developers` room; the frontend
  refetches the authenticated REST API. Developers are notified of new reports
  and reporter replies; reporters are notified of staff replies and status/merge
  updates.

### Legacy migration (two phases)
1. `backend/db/migrations/186-signal-to-dev.sql` is additive: creates the new
   tables, copies `bug_reports`, `support_tickets` and
   `support_ticket_responses` with status/priority mapping and timeline events,
   and leaves old tables in place for rollback.
2. `backend/db/migrations/186-drop-legacy-reports.sql` drops legacy tables
   after verification: run
   `psql "$DATABASE_URL_DIRECT" -v ON_ERROR_STOP=1 -f backend/db/migrations/186-drop-legacy-reports.sql`.

`backend/test/reports-migration.test.js` covers the copy + drop sequence.

---

## `routes/supports.js` — Support Links (3 endpoints)

| Route | Auth | Role | Description |
|-------|------|------|-------------|
| GET `/:ue` | No | Any | List with author_pseudo |
| POST `/` | Yes | teacher/admin | `{ ue, label, url }` — URL must be http(s):// |
| DELETE `/:id` | Yes | teacher/admin | Hard delete |

---

## `routes/messages.js` — Chat Messages (14 endpoints)

| Route | Auth | Input/Params | Description |
|-------|------|--------------|-------------|
| GET `/search?q=` | Yes | — | ILIKE on pseudo/ref, exclude self, limit 10 |
| GET `/contacts?q=&limit=&offset=` | Yes | — | All users, sorted: teachers→admins→others, ILIKE filter, paginated |
| GET `/global?before=&limit=` | Yes | — | Cursor pagination (max 500), DESC then ASC |
| GET `/private/:userId?before=&limit=` | Yes | — | Cursor pagination (max 500), both directions |
| POST `/` | Yes | `{ content, receiver_id?, is_global? }` | Profanity filter on global, push notif for private, Socket emit |
| PATCH `/seen` | Yes | `{ ids: number[] }` | Batch mark, emit message:seen to senders |
| PATCH `/:id/seen` | Yes | — | Legacy single mark |
| POST `/upload` | Yes | `FormData{ file }` | Max 10MB, Cloudinary or local, returns `{ filename, url, isImage }` |
| GET `/unread` | Yes | — | Global count + per-contact { unread, pending } |
| POST `/global/read` | Yes | `{ messageId }` | UPSERT with GREATEST |
| DELETE `/:id` | Yes | — | Sender only, Cloudinary cleanup if file, Socket emit |
| GET `/favorites` | Yes | — | Array of contact IDs |
| POST `/favorites` | Yes | `{ contact_id }` | ON CONFLICT DO NOTHING |
| DELETE `/favorites/:contactId` | Yes | — | Hard delete |

---

## `routes/suggestions.js` — BDE Suggestions (6 endpoints)

| Route | Auth | Role | Input | Description |
|-------|------|------|-------|-------------|
| POST `/` | Yes | student/teacher/admin | `{ titre, contenu, anonyme }` | Profanity filter |
| GET `/` | Yes | bde | `?limit=&offset=` | Anonymizes nom/prenom/email/ref |
| PATCH `/:id` | Yes | bde | `{ statut, justification? }` | statut: recu/accepte/a_discuter/refuse, refuse requires justification |
| POST `/confirm` | Yes | bde | — | Publishes a summary announcement signed "BDE" and archives the processed suggestions |
| POST `/:id/author` | Yes | developer | `{ reason }` | Reveals an anonymous author (abuse only); always written to `admin_audit_log` |
| POST `/report` | Yes | bde/admin | `{ suggestions }` | Generate PDF via jsPDF |

---

## `routes/push.js` — Push Notifications (5 endpoints)

| Route | Auth | Input | Description |
|-------|------|-------|-------------|
| POST `/subscribe` | Yes | `{ subscription: { endpoint, keys: { auth, p256dh } } }` | UPSERT |
| DELETE `/subscribe` | Yes | `{ endpoint }` | Hard delete |
| GET `/notifications` | Yes | — | Last 50, ORDER BY created_at DESC |
| PATCH `/notifications/read` | Yes | `{ ids: number[] }` | Mark is_read = TRUE |
| GET `/notifications/unread-count` | Yes | — | `{ count }` |

---

## `routes/pings.js` — Pings (4 endpoints)

| Route | Auth | Input | Description |
|-------|------|-------|-------------|
| POST `/` | Yes | `{ receiver_id }` | Cannot ping self, check existing (delete if accepted/refused, reject if pending), Socket emit `ping:new` |
| GET `/` | Yes | — | All pings (sent + received) with sender/receiver details |
| PATCH `/:id/accept` | Yes | — | Receiver only, Socket emit `ping:accepted` |
| PATCH `/:id/refuse` | Yes | — | Receiver only, Socket emit `ping:refused` |

---

## `services/notificationService.js` — Web Push

### Functions
```js
@async @function sendPushToUser(userId, { title, body, tag, url?, type? })
@description Fetches push subscriptions for userId, sends in parallel batches (concurrency: 10), saves notification to push_notifications table, cleans up 410/404 subscriptions
@returns {Promise<void>}

@async @function sendPushToAll({ title, body, tag, url?, type? })
@description Fetches ALL subscriptions (DISTINCT endpoint), sends in parallel batches, saves notifications, cleans up invalid subscriptions
@returns {Promise<void>}
```

---

## `services/suggestionPdf.js` — PDF Report

```js
@function generateSuggestionReport(suggestions)
@description Generates styled PDF: navy header + gold accents, summary cards, category sections with colored accent bars, justification boxes, footer per page
@returns {jsPDF} document
```

---

## Database Schema (full in `db/schema.sql`)

### Tables
- `users` — id, ref (UNIQUE), nom, prenom, email (UNIQUE), pseudo (UNIQUE), password, role (ENUM), avatar, ues (TEXT[]), first_login (DEFAULT TRUE), created_at, updated_at (auto-trigger)
- `password_reset_tokens` — id, user_id (FK), token_hash (SHA-256, UNIQUE), expires_at, used_at
- `user_two_factor` — user_id (PK, FK), secret, last_step, enabled_at; a row means the second factor is on
- `recovery_codes` — id, user_id (FK), code, used_at
- `supports` — id, ue (CHECK valid), label, url (https://), author_id
- `messages` — id, sender_id, receiver_id (NULL for global), content (NOT NULL), is_global, seen, seen_at, created_at, indexes on sender/receiver/created
- `global_chat_read` — user_id (PK, FK), last_read_msg_id, updated_at
- `suggestions` — id, student_id (NULL when anonymous), anonymous_author (encrypted), titre, contenu, anonyme, statut (recu/accepte/a_discuter/refuse), justification, created_at, updated_at
- `invitations` — id, code (UNIQUE), role, max_uses, use_count, used_by, created_by, expires_at
- `push_subscriptions` — id, user_id (FK), endpoint, auth_key, p256dh_key, UNIQUE(user_id, endpoint)
- `push_notifications` — id, user_id (FK), type, title, body, data (JSONB), is_read, created_at
- `pings` — id, sender_id (FK), receiver_id (FK), status (pending/accepted/refused), created_at, responded_at, UNIQUE(sender_id, receiver_id)
- `announcement_reactions` — id, announcement_id (FK), user_id (FK), reaction_type, UNIQUE(announcement_id, user_id)
- `chat_favorites` — user_id, contact_id, PRIMARY KEY(user_id, contact_id)
- `reports` — id, reporter_id (FK), category, title, description (encrypted), context (JSONB), status (received/in_progress/resolved/closed), priority (low/normal/high/urgent), assignee_id (FK, developer), github_issue_url, duplicate_of_id (FK self), merged_at, closed_reason, created_at, updated_at, resolved_at, closed_at, origin; CHECK security priority and no self-duplicate
- `report_messages` — id, report_id (FK cascade), author_id (FK), author_side (reporter/staff), author_role, body (encrypted), copied_from_id (FK self), created_at
- `report_internal_notes` — id, report_id (FK cascade), author_id (FK), body (encrypted), created_at
- `report_events` — id, report_id (FK cascade), type (created/status_changed/merged), actor_id, from_status, to_status, created_at (reporter-visible timeline)
- `report_attachments` — id, report_id (FK cascade, NULL for drafts), uploader_id (FK), storage_key, resource_type, mime_type, size_bytes, created_at, expires_at (24h for unlinked drafts)

### Indexes
- GIN on `users.ues`
- Composite on `messages(is_global, created_at ASC)`, `messages(sender_id, receiver_id)`, `messages(receiver_id, sender_id)`
- Indexes on `invitations(expires_at, use_count)`, `push_subscriptions(endpoint_lookup)`
- Indexes on `suggestions(statut, student_id)`, `global_chat_read(user_id)`
- Report indexes: `reports(reporter_id, updated_at DESC)`, `reports(duplicate_of_id, status, priority, updated_at DESC)`, partial `reports(assignee_id)`, `report_messages(report_id, created_at ASC)`, `report_internal_notes(report_id, created_at ASC)`, `report_events(report_id, created_at ASC)`, `report_attachments(report_id)`, partial draft index on `expires_at`

### Seed Data (local/CI only)
`node backend/db/seed.dev.js` creates the test accounts used by the backend test suite
(`ADMIN001`, `STD25001`, `PROF001`, `DEV001`) with fixed UUIDs (`SEED_IDS`), and
exports `insertUser` for test fixtures. **It must never run against production.** In production the
server logs a `CRITICAL` warning at startup if any account still uses the seed password.

### Ids and personal data
- Every id is `UUID DEFAULT uuidv7()` (time-ordered, so `id < cursor` pagination still works).
  Route params are checked by `services/ids.js` (`uuidParams`): a malformed id is a 400.
- `services/crypto.js` (key: `DATA_KEY`): AES-256-GCM for data that must be read back
  (names, emails, messages, suggestions, report descriptions/messages/internal notes, push
  subscriptions and notifications, session IP/user agent, audit details), keyed HMAC for
  values only compared (`email_lookup`, `endpoint_lookup`, invitation codes, reset tokens,
  rate-limit keys).
  Refresh and CSRF tokens stay SHA-256 (32 random bytes). Passwords stay bcrypt.
- Encrypted columns cannot be searched in SQL: the admin user search matches emails exactly.
