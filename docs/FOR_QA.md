# Quality Assurance — FOR_QA

## Test Architecture

```
backend/
└── test/
    ├── api.test.js              # Core API smoke tests
    ├── routes.test.js           # Extended route tests
    ├── messages.test.js         # Message CRUD, search, contacts, seen, upload, delete
    ├── security.test.js         # JWT attacks, SQL injection, XSS, authorization, input validation
    ├── session.test.js          # Refresh rotation, CSRF, revocation, session limits, purge
    ├── socket.test.js           # Socket.IO events, BDE sync, private messaging
    ├── socket-join-auth.test.js # Socket identity, forged events, session revocation
    ├── reports.test.js          # Unified reports privacy, attachments, merge, limits, request ids
    ├── reports-migration.test.js # Legacy support_tickets/bug_reports copy + drop migration
    ├── mailer.test.js           # Email URL building, sending, fallbacks
    └── suggestionPdf.test.js    # PDF generation, content, sections, endpoint
e2e/
├── playwright.config.js         # Starts backend + Vite, Chromium project
├── global-setup.js              # Checks seed accounts, resets DEV001 2FA/reports/rate limits
└── tests/reports.spec.js        # Reporter screenshot + dev reply + reporter sees reply
```

**Backend**: Mocha + Chai + Supertest  
**Frontend**: Mocha + Chai (chat utils, ContactList, roleFilter, report utils)  
**E2E**: Playwright Chromium (activated in CI when `e2e/playwright.config.*` exists)

### Test Runner & Config
```json
{
  "timeout": 10000,  // 10 seconds per test
  "exit": true       // Force exit when done
}
```

Run with:
```bash
cd backend && npm test     # Sets NODE_ENV=test (disables rate limiting)
cd frontend && npm test    # Frontend tests
cd frontend && npm run lint && npm run build

# E2E: PostgreSQL schema + seed must be loaded, backend/frontend deps installed
npm ci --prefix e2e && npx --prefix e2e playwright install chromium
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f backend/db/schema.sql
node backend/db/seed.dev.js
npm test --prefix e2e
```

The E2E config refuses `NODE_ENV=production`, clears report/2FA/session/rate-limit
state for the seed accounts (`STD25001`, `DEV001`) in `global-setup.js`, and
starts both servers itself. Defaults are backend `3001` and frontend `5173`;
override with `E2E_BACKEND_PORT` / `E2E_FRONTEND_PORT` when those ports are busy.

---

## Backend Test Coverage

### `api.test.js` — Core API Smoke Tests

| Area | Tests | What it verifies |
|------|-------|------------------|
| AUTH | 7 | Login valid/invalid/missing, GET /me token/no-token/invalid, forgot-password validation, reset-password validation |
| SECURITY | 3 | SQL injection login/password, XSS in message |
| ADMIN | 4 | Stats no-token/ok, users no-token, invitations create |
| MESSAGES | 6 | Global no-token/ok, post empty/ok/private-no-receiver, search no-token, delete no-token/not-found |

### `routes.test.js` — Extended Route Tests

| Area | Tests | What it verifies |
|------|-------|------------------|
| SUPPORTS | 6 | GET by UE, POST no-token/missing-UE/label/URL, DELETE no-token |
| SUGGESTIONS | 7 | POST no-token/missing-titre/missing-contenu/whitespace, GET no-token, PATCH no-token, CONFIRM no-token |
| ADMIN | 4 | PATCH role no-body/invalid, GET invitations, edge cases |
| AUTH (edge) | 5 | Login extra fields, reset-password edge cases, GET /me field check |
| MESSAGES (edge) | 2 | Private with user ID, seen non-existent |

### `security.test.js` — Security Tests

| Area | Tests | What it verifies |
|------|-------|------------------|
| JWT | 9 | No header, malformed, empty token, wrong secret, expired, "none" alg, non-existent user, invalid format |
| AUTH HEADER | 5 | Token in query/body, spaces-only, colon separator, multiple headers |
| SQL INJECTION | 5 | Login: `' OR 1=1--`, `' OR '1'='1`, `'; DROP TABLE`, message search/content |
| XSS | 3 | Script tag in message, safe message, HTML entities |
| AUTHORIZATION | 5 | Admin/messages/auth/me no-token, admin stats with token |
| INPUT VALIDATION | 10 | Whitespace/null/object/long(10k)/unicode/duplicate-pseudo/special-chars, empty/whitespace pseudo, avatar no-file |
| HTTP TAMPERING | 2 | PUT on messages/global, DELETE on auth/me |
| MALFORMED | 1 | Invalid JSON body |

### `session.test.js` — Session Tests

| Area | What it verifies |
|------|------------------|
| Tokens | 15-minute access token, `sub`/`sid`/`tv`/`iss`/`aud`, no role or UEs in claims |
| Cookie | `HttpOnly`, `SameSite=Strict`, `Path=/api/auth` |
| CSRF | Refresh without token → 403, wrong token → 403 |
| Rotation | Refresh token changes; previous token accepted only inside the grace window |
| Reuse | Reuse outside grace revokes the session (`reuse`) and blocks further refresh |
| Logout | Current session only, then all sessions with `logout-all` |
| Session list | Only own sessions, one `current`, foreign revocation → 404 |
| Password change | Other sessions revoked, current device gets a new session and token |
| Role change | Target sessions revoked and access token rejected |
| Purge | Expired and old revoked sessions deleted, active session kept |

### `socket-join-auth.test.js` — Socket Session Tests

| Test | What it verifies |
|------|------------------|
| Spoofed `user:join` | Room bound to the authenticated id, attacker receives nothing |
| Forged global event | Client cannot relay a fake `message:global` |
| BDE event | Non-BDE socket rejected |
| Revocation | `session:revoked` emitted and socket disconnected |

### `socket.test.js` — Real-Time Tests

| Test | What it verifies |
|------|------------------|
| user:join creates room + private msg | Targeted delivery |
| message:global reaches all clients | Broadcast works |
| message:seen notifies sender only | Correct targeting |
| disconnect cleans up | No errors |
| user:online emitted | Online status broadcast |
| user:offline emitted | Offline status broadcast |
| Private message only to participants | 3rd client does NOT receive |
| BDE: drag-start/over/end reaches others | Room-based broadcast |
| BDE: update reaches others | Status changes synced |
| Non-BDE don't receive BDE events | Room isolation |

### `mailer.test.js` — Email Tests

| Test | What it verifies |
|------|------------------|
| buildResetUrl correct/encoding/trailing-slash | URL format |
| Fallback to FRONTEND_URL/localhost | Multiple env var support |
| Undefined/missing/empty/whitespace email throws | Required validation |
| SMTP sends correctly | Nodemailer called correctly |
| No provider = skipped=true | Graceful fallback |
| Reset URL always valid | Even without email config |
| Resend API success/failure | Correct API call and error handling |

### `reports.test.js` — Unified Reports Tests (#186)

| Test | What it verifies |
|------|------------------|
| Context + encryption + developer-only | Whitelisted context only (no tokens/message content), encrypted description, security priority, admin denied, developer access |
| Private screenshots | Upload/validate via private pipeline, owner/developer-only download, draft deletion, no public URL |
| Duplicate merge privacy | Canonical merge, staff reply propagation, reporter isolation (no other reporter/message/note exposure), duplicate status sync |
| Description limits + rate limit | Overlong description rejected, 5 reports/hour/user enforced (429) |
| Request ids | `X-Request-Id` returned and exposed through CORS |

### `reports-migration.test.js` — Legacy Migration Tests (#186)

| Test | What it verifies |
|------|------------------|
| Additive migration + cleanup | Creates unified tables, copies `bug_reports`, `support_tickets`, `support_ticket_responses` with mapped status/priority and events, then cleanup migration drops legacy tables |

### `suggestionPdf.test.js` — PDF Tests

| Test | What it verifies |
|------|------------------|
| PDF is valid | Starts with `%PDF-`, size > 1000 bytes |
| Contains branding/content/sections | Title, suggestions, Acceptees/Refusees/A approfondir |
| Contains justification | For refused suggestions |
| Shows Anonyme | Anonymous suggestions handled |
| Summary section present | RESUME + counts |
| Multi-page for 25 suggestions | Pagination works |
| Empty sections handled | Graceful rendering |
| Returns Buffer | Correct output type |
| Endpoint: no token/missing/empty/valid | Full endpoint testing |

---

## Frontend Test Coverage

| File | Tests | What it verifies |
|------|-------|------------------|
| `chat-utils.test.js` | isSameDay, getDayDiff, formatTime, formatDateLabel, formatMessageTime, formatTooltipDate, isFileMessage, parseFileContent, shouldGroup |
| `ContactList.test.js` | Search input, filtered contact list, online indicator, role badges |
| `roleFilter.test.js` | expandRoleFilter, determineRegisterRole, validateRegisterEmail |
| `reportContext.test.js` | sanitizeRoute (query/hash/UUID/ref/token), describeClient browsers/OS/fallback, report context whitelist + last error id |
| `shake.test.js` | preference persistence/default, iOS permission flow, cooldown/window shake detector, editable target detection |
| `reportUi.test.js` | categories, status timeline order, labels for statuses/priorities, date formatting fallback |

---

## E2E Coverage (Playwright)

### `reports.spec.js` — Report with screenshot + developer reply (#186)

Scenario:
1. `STD25001` logs in, opens "…" → "Signaler un problème", sees attached context preview (Page `/`, no token/message content), fills description, uploads a PNG screenshot, and submits.
2. Reporter sees the created report, screenshot, and "Reçu" timeline status.
3. `DEV001` logs in, enrols a second factor (TOTP generated from the displayed setup key), opens the developer report console, selects the report, confirms description/screenshot, changes status to `in_progress`, and posts a public reply.
4. Reporter reloads `/reports/:id` and sees the reply and "En cours" status.

The dev account gets a fresh 2FA enrolment and sessions are cleared in
`global-setup.js` because developer login requires a second factor (#181).

---

## How to Add Tests

### Backend
```js
const request = require("supertest");
const app = require("../server");

describe("MY FEATURE", () => {
  it("does something", async () => {
    const res = await request(app)
      .get("/api/health")
      .expect(200);
    assert.equal(res.body.status, "ok");
  });
});
```

### Guidelines
- Test **happy path** (200/201) + **all error codes** (400, 401, 403, 404, 409)
- Test **edge cases** (empty, null, long, Unicode, SQLi, XSS)
- Test **authorization** (no token, wrong role, invalid token, expired token)
- Tests should be **independent** and **idempotent**
- Backend: use `request(app)` from supertest, `NODE_ENV=test` disables rate limiting
- Frontend: place test file next to source with `.test.js` extension

### Authentication for protected routes
```js
// Admins and developers need a second factor (#181): loginAs sets it up.
const { loginAs } = require("./helpers/login");

let adminToken;
before(async () => {
  const res = await loginAs("ADMIN001");
  adminToken = res.body.token;
});

it("protected route", async () => {
  await request(app)
    .get("/api/admin/stats")
    .set("Authorization", `Bearer ${adminToken}`)
    .expect(200);
});
```

---

## Pre-Production Checklist

- [ ] All backend tests pass: `cd backend && npm test`
- [ ] Frontend tests pass: `cd frontend && npm test`
- [ ] E2E suite passes with fresh schema + seed: `npm test --prefix e2e`
- [ ] No lint errors: `cd frontend && npm run lint`
- [ ] Frontend builds: `cd frontend && npm run build`
- [ ] Legacy report migrations reviewed: additive `186-signal-to-dev.sql` applied, data verified, then `186-drop-legacy-reports.sql`
- [ ] Report screenshots private storage configured (Cloudinary private assets or persistent disk); public `/uploads` exposes no report files
- [ ] Environment variables set in production
- [ ] CORS `origin` restricted to production URL
- [ ] `JWT_SECRET` is a production-worthy random string
- [ ] Rate limiting active (not in test mode)
- [ ] VAPID keys persisted in production
- [ ] Cloudinary uploads work (avatars, chat, announcements)
- [ ] Push notifications work (service worker + VAPID keys)
- [ ] Socket.IO connects in production (CORS config)
- [ ] Keep-alive ping configured (prevent Render sleep)
- [ ] Invitation codes generate and validate
- [ ] Role-based access control works (admin, bde, teacher, student)
- [ ] New student registration works from the admin panel (Nov tab)
