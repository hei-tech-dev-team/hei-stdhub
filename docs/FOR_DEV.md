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

### Deployment
- Frontend: Vercel (SPA rewrites and security headers in frontend/vercel.json)
- Backend: Render (keep-alive ping via start.sh)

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
├── backend/
│   ├── package.json
│   ├── server.js                        # Entry point: Express, Socket.IO, rate limiting, VAPID, schema migrations
│   ├── start.sh                         # Production startup script
│   ├── .mocharc.json
│   ├── db/
│   │   ├── index.js                     # PostgreSQL pool
│   │   ├── schema.sql                   # Full database schema (drops tables first)
│   │   └── seed.dev.sql                 # Local/CI test accounts — never production
│   ├── config/
│   │   └── auth.js                      # Token TTLs, cookie options, issuer/audience, session limits
│   ├── middleware/
│   │   ├── auth.js                      # Access token + session verification
│   │   ├── clientIp.js                  # Trusted proxy client IP
│   │   └── profanity.js                 # Profanity filter (EN/FR/MG/leetspeak)
│   ├── routes/
│   │   ├── auth.js                      # 18 endpoints — register, login, refresh, sessions, password reset, profile, avatar
│   │   ├── admin.js                     # 12 endpoints — users, invitations, stats, class upgrade
│   │   ├── supports.js                  # 3 endpoints — external links CRUD
│   │   ├── messages.js                  # 14 endpoints — chat, search, upload, favorites, seen, unread
│   │   ├── suggestions.js               # 5 endpoints — submit, list, patch, confirm, report
│   │   ├── push.js                      # 5 endpoints — subscribe, unsubscribe, notifications
│   │   └── pings.js                     # 4 endpoints — send, list, accept, refuse
│   ├── services/
│   │   ├── tokenAuth.js                 # HS256 access tokens with session binding
│   │   ├── sessionService.js            # Refresh rotation, revocation, cache, purge
│   │   ├── sessionCleanupJob.js         # Daily purge of expired or old revoked sessions
│   │   ├── notificationService.js       # Web Push notification sender (batched, concurrency 10)
│   │   └── suggestionPdf.js            # PDF report generator (jsPDF, navy/gold)
│   ├── test/                            # Backend test files
│   └── uploads/                         # Local file storage fallback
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
│       │   └── roleFilter.js            # Role expansion, registration helpers
│       ├── assets/
│       │   └── logos.js                 # Logo URLs
│       ├── pages/                       # 14 page components
│       └── components/                  # Reusable components
│           ├── layout/                  # Sidebar, Navbar
│           ├── chat/                    # ChatLayout, ContactList, MessagePanel, useLongPress
│           ├── archives/                # ArchiveGrid, ArchiveCard
│           ├── td/                      # StudentUpload, TeacherInbox
│           └── ui/                      # Avatar, Badge, OnboardingModal, GlassDomeLogo, etc.
└── database/
    ├── migration_invitations.sql
    ├── migration_first_login.sql
    ├── migration_student_email_suffix.sql
    ├── migration_multi_use_invitations.sql
    ├── migration_alumni_support.sql
    ├── migration_chat_seen_pseudo_unique.sql
    ├── migration_scale_500.sql
    ├── migration_chat_emoji_transfer_answer.sql
    ├── migration_groupe_column.sql
    ├── migration_developer_role.sql
    ├── migration_refactor_td_exams.sql
    ├── migration_remove_alumni.sql
    ├── migration_remove_levels.sql
    └── migration_remove_groupe.sql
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
| `/ping-box` | PingBoxPage | Protected | Manage incoming/outgoing pings |
| `/std-news` | STDnewsPage | Protected | Announcements feed with reactions |

---

## Database Schema

### Enums
- `user_role`: `student`, `teacher`, `admin`, `bde`, `developer`

### Valid UE Codes
WEB1, WEB2, WEB3, PROG1, PROG2-POO, PROG2-API, PROG3, PROG4, PROG5, SYS1, SYS2, SYS3, DONNEES1, DONNEES2, THEORIE1-P1, THEORIE1-P2, MGT2, IA1, MOB1, SECU1, SECU2

### Groups (`groupe`)
- Removed: the `groupe` column and the group letter input are gone
  (migration_remove_groupe.sql).

### Seed Data (local/CI only)
- `backend/db/seed.dev.sql` creates test accounts (`ADMIN001`, `STD25001`, `PROF001`, `DEV001`) for local development and the test suite. **Never apply it to production.**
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
- **BDE Sync**: BDE members join `bde` room. Drag-and-drop events scoped via `socket.to("bde")`.
- **Push Notifications**: Sent via `sendPushToUser` (private messages) or `sendPushToAll` (announcements) with concurrency control (10 parallel). Invalid subscriptions cleaned up on 410/404.
- **Connection Auth**: JWT verified via `socket.handshake.auth.token` on connection.
- **Performance**: `perMessageDeflate` compression (threshold: 1KB), `maxHttpBufferSize` (1MB), `connectionStateRecovery` (2 min window), `pingTimeout` (20s).
- **Reconnection**: Stale rooms cleaned on reconnect. `refreshSocket()` for token changes.

---

## File Storage

- **Avatars**: Cloudinary `hei-stdhub/avatars` folder, 200x200 crop (local fallback: `backend/uploads/avatars/`). Max 5MB.
- **Chat files**: Cloudinary `hei-stdhub/chat` folder (local fallback: `backend/uploads/chat/`). Max 10MB. Supports docs, images, code files.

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
| BACKEND_URL | No | — | Self-ping URL for Render keep-alive |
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

# Database (local): run schema.sql, then seed.dev.sql, then migrations in order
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
cd frontend && npm test   # Mocha/Chai (chat utils)
```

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
5. "Confirm & generate report" posts summary to global chat + generates PDF + deletes all suggestions.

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
