# ALL_ABOUT_API — API Concepts & Reference

## What is an API?

**API** (Application Programming Interface) is a set of rules that allows one software application to communicate with another. In web development, the term usually refers to **HTTP APIs** where a client (e.g., a React frontend) sends requests to a server (e.g., Express) and receives responses.

```
┌─────────────┐   HTTP Request   ┌─────────────┐   SQL Query   ┌────────────┐
│  Frontend   │ ───────────────→ │  Backend     │ ───────────→ │ PostgreSQL │
│  (React)    │ ←─────────────── │  (Express)   │ ←─────────── │ (Database) │
└─────────────┘   JSON Response  └─────────────┘   Result Rows └────────────┘
```

---

## HTTP Methods

| Method | Purpose | CRUD | Example in this project |
|--------|---------|------|------------------------|
| `GET` | Read data | Read | `GET /api/messages/global` |
| `POST` | Create data | Create | `POST /api/messages` |
| `PATCH` | Partial update | Update | `PATCH /api/messages/seen` |
| `DELETE` | Remove data | Delete | `DELETE /api/messages/:id` |
| `PUT` | Full replace | Update | Not used (we use PATCH) |

### HTTP Status Codes

| Code | Meaning | When it happens |
|------|---------|-----------------|
| `200` | OK | Successful GET, PATCH, DELETE |
| `201` | Created | Successful POST (resource created) |
| `400` | Bad Request | Missing field, invalid input |
| `401` | Unauthorized | No token or invalid token |
| `403` | Forbidden | Wrong role (e.g., student on admin route) |
| `404` | Not Found | Resource doesn't exist |
| `409` | Conflict | Duplicate ref/email/pseudo |
| `429` | Too Many Requests | Rate limited |
| `500` | Server Error | Database down, uncaught exception |

---

## REST Principles

This API follows **REST** (Representational State Transfer) conventions:

1. **Resources mapped to URLs**: `/api/users`, `/api/messages`
2. **HTTP methods as actions**: GET to read, POST to create, PATCH to update, DELETE to remove
3. **Stateless**: Each request contains all info needed (auth token in header)
4. **JSON responses**: All responses are JSON objects
5. **Nested resources**: `/api/messages/private/:userId` — private messages for a user

---

## Express Route Handlers

Every route handler follows the same pattern:

```js
// 1. Validate input: 400 { error } before the handler runs
const body = { title: text(LIMITS.title, "Titre requis."), user_id: uuid().nullish() };

router.METHOD("/path", auth, validate({ body }), async (req, res) => {
  try {
    // 2. Do the work (DB query, file upload, etc.) with the checked values
    const { rows } = await db.query("SQL avec $1", [req.body.title]);

    // 3. Return success
    res.status(200).json(rows);
  } catch (err) {
    // 4. Log the real error
    console.error(err);
    // 5. Return safe user-friendly message
    res.status(500).json({ error: "Erreur serveur." });
  }
});
```

### Validation

`backend/middleware/validate.js` checks `params`, `query` and `body` against zod
schemas and replaces them with the parsed values: texts are trimmed, unknown
fields dropped. Ids in the path are checked by `uuidParams` (`services/ids.js`).
A route that writes without a body schema fails `test/validation.test.js`.

- Text limits live in `shared/limits.js`: the forms use the same values as `maxLength`.
- An error is always `{ "error": "message en français" }`, whatever the status.

### Route Parameters

| Source | Access | Example |
|--------|--------|---------|
| URL path | `req.params.id` | `/api/messages/5` → `req.params.id = "5"` |
| Query string | `req.query.q` | `/api/messages/search?q=hello` → `req.query.q = "hello"` |
| Request body | `req.body.content` | `POST { "content": "hi" }` → `req.body.content = "hi"` |
| Auth user | `req.user.id` | Set by JWT middleware |

---

## WebSocket (Socket.IO)

### What is WebSocket?

WebSocket is a **full-duplex** communication protocol that keeps a persistent connection open between client and server. Unlike HTTP (request-response), the server can **push** data to clients at any time.

### HTTP vs WebSocket

| Aspect | HTTP | WebSocket |
|--------|------|-----------|
| Connection | Opens and closes per request | Stays open (long-lived) |
| Direction | Client → Server (request), Server → Client (response) | Bidirectional (both can send anytime) |
| Use case | CRUD operations, file uploads, authentication | Real-time chat, live updates, notifications |
| Overhead | Headers per request (cookies, auth, etc.) | Minimal after initial handshake |

### In this project

```js
// Client (frontend) — send and listen
const socket = await getSocket();
socket.emit("user:join", userId);                    // Client → Server
socket.on("message:global", (msg) => setMessages()); // Server → Client

// Server (backend) — broadcast
const io = req.app.get("io");
io.emit("message:global", fullMsg);                   // Server → ALL clients
io.to(`user:${userId}`).emit("message:private", msg); // Server → specific user
```

### Events Reference

| Event | Direction | Payload | Description |
|-------|-----------|---------|-------------|
| `user:join` | Client → Server | `userId` | Joins socket room, tracks online |
| `message:global` | Server → All | `fullMsg` | New global chat message |
| `message:private` | Server → User | `fullMsg` | New private message |
| `message:seen` | Server → Sender | `{ messageId, readerId }` | Receiver read the message |
| `message:deleted` | Server → All | `{ messageId, isGlobal, receiverId, senderId }` | A message was deleted |
| `unread:update` | Server → Sender | `{ contactId, unread, pending }` | Unread count changed |
| `user:online` / `user:offline` | Server → All | `userId` | Online status change |
| `typing:started` / `typing:stopped` | Server → User/Room | `{ userId, pseudo }` | Typing indicators |
| `ping:new` | Server → Receiver | `{ id, sender, created_at }` | New ping received |
| `ping:accepted` | Server → Sender | `{ id, receiver_id }` | Ping accepted |
| `ping:refused` | Server → Sender | `{ id, receiver_id }` | Ping refused |
| `user:registered` | Server → All | `newUser` | New user registered |
| `report:updated` | Server → User | `{ reportId, kind }` | A report/reply/status changed; refetch over REST (no content) |
| `bde:drag-*` | Client ↔ Server | various | Real-time Kanban drag sync |
| `bde:update` | Server → BDE room | `{ id, statut, justification }` | Suggestion status updated |

---

## Axios (HTTP client)

| Operation | Code |
|-----------|------|
| GET | `api.get("/messages/global")` |
| POST | `api.post("/messages", { content, is_global: true })` |
| PATCH | `api.patch("/auth/profile", { pseudo })` |
| DELETE | `api.delete("/messages/5")` |
| Upload | `api.post("/upload", formData, { headers: { "Content-Type": "multipart/form-data" } })` |

The configured instance (`api/axios.js`) automatically:
- Adds `Authorization: Bearer <token>` header
- Refreshes the access token once on 401 and replays the request
- Redirects to `/login` when the refresh session is invalid

---

## Complete API Route Reference

Every response includes an `X-Request-Id` header (exposed via CORS) for error
correlation; the frontend keeps the last failed request id for report context.

### Auth (`/api/auth`)

| Method | Path | Auth | Role | Description |
|--------|------|------|------|-------------|
| POST | `/register` | No (invite) | student/teacher/admin | Register with invite code; role comes from the code, never from the body |
| POST | `/login` | No | Any | Single-field login: student ref (STD…), teacher (PROF…) or admin/dev code (3 req/15min rate limit); returns access token, CSRF token and refresh cookie |
| POST | `/refresh` | Cookie | Any | Rotate the refresh token and return a new 15-minute access token |
| POST | `/logout` | Cookie + CSRF | Any | Revoke the current session |
| POST | `/logout-all` | Bearer | Any | Revoke every session of the user |
| GET | `/sessions` | Bearer | Any | List active sessions, current one flagged |
| DELETE | `/sessions/:id` | Bearer | Owner | Revoke one owned session |
| GET | `/user/:ref` | Yes | Any | Get public profile by reference |
| POST | `/forgot-password` | No | Any | Request password reset code via push notification |
| POST | `/forgot-password/verify-code` | No | Any | Verify 6-char reset code, returns reset token |
| GET | `/reset-password/:token` | No | Any | Verify reset token validity |
| POST | `/reset-password` | No | Any | Execute password reset with token |
| GET | `/me` | Yes | Any | Get current authenticated user |
| POST | `/verify-invite` | No | Any | Validate invitation code, return role |
| PATCH | `/profile` | Yes | Any | Update pseudo (checks uniqueness) |
| PATCH | `/password` | Yes | Any | Change password (requires current) |
| PATCH | `/avatar` | Yes | Any | Upload avatar (Cloudinary/local, max 5MB) |

### Messages (`/api/messages`)

| Method | Path | Auth | Role | Description |
|--------|------|------|------|-------------|
| GET | `/search?q=` | Yes | Any | Search users by ref/pseudo (limit 10) |
| GET | `/contacts?q=&limit=&offset=` | Yes | Any | List all users with pagination (default 200) |
| GET | `/global?before=&limit=` | Yes | Any | Global messages (cursor pagination, max 500) |
| GET | `/private/:userId?before=&limit=` | Yes | Any | PM history (cursor pagination, max 500) |
| POST | `/` | Yes | Any | Send message (global/private) + push notification |
| PATCH | `/seen` | Yes | Any | Batch mark messages as seen `{ ids: number[] }` |
| PATCH | `/:id/seen` | Yes | Any | Mark single message as seen (legacy) |
| POST | `/upload` | Yes | Any | Upload file for chat sharing (max 10MB) |
| GET | `/unread` | Yes | Any | Unread counts (global + per-contact) |
| POST | `/global/read` | Yes | Any | Mark global chat read up to messageId |
| DELETE | `/:id` | Yes | Sender | Delete own message (sender only) + Cloudinary cleanup |
| GET | `/favorites` | Yes | Any | List favorite contact IDs |
| POST | `/favorites` | Yes | Any | Add contact to favorites |
| DELETE | `/favorites/:contactId` | Yes | Any | Remove contact from favorites |
| PUT | `/blocks/:userId` | Yes | Any | Block a member: no private message or ping between the two (403). Feed and global chat do not change |
| DELETE | `/blocks/:userId` | Yes | Any | Unblock a member |


### Supports (`/api/supports`)

| Method | Path | Auth | Role | Description |
|--------|------|------|------|-------------|
| GET | `/:ue` | No | Any | List support links for UE |
| POST | `/` | Yes | teacher/admin | Add support link |
| DELETE | `/:id` | Yes | teacher/admin | Delete support link |

### Suggestions (`/api/suggestions`)

| Method | Path | Auth | Role | Description |
|--------|------|------|------|-------------|
| POST | `/` | Yes | student/teacher/admin | Submit suggestion |
| GET | `/` | Yes | bde | List suggestions (?limit=, ?offset=) |
| PATCH | `/:id` | Yes | bde | Update suggestion status (recu/accepte/a_discuter/refuse) |
| POST | `/confirm` | Yes | bde | Confirm round: publish a "BDE" announcement + archive |
| POST | `/:id/author` | Yes | developer | Reveal an anonymous author (`{ reason }`, audited) |
| POST | `/report` | Yes | bde/admin | Generate PDF report |

### Reports (`/api/reports`) (#186)

Reporter endpoints. Users can only read their own reports; limits per user:
5 creations/hour, 20 screenshot uploads/hour, 30 replies/hour.

| Method | Path | Auth | Role | Description |
|--------|------|------|------|-------------|
| POST | `/attachments` | Yes | Any | Upload 1–3 screenshots (`files[]`) to private storage; returns attachment ids (24h drafts) |
| GET | `/attachments/:id` | Yes | Owner/developer | Download private screenshot (`private, no-store`) |
| DELETE | `/attachments/:id` | Yes | Owner | Delete own unlinked draft screenshot |
| POST | `/` | Yes | Any | Create report `{ category, description, context?, attachment_ids? }` |
| GET | `/` | Yes | Any | List own reports `?status=&category=&limit=&offset=` |
| GET | `/:id` | Yes | Owner | Own report detail: description, context, messages, timeline events, attachments |
| POST | `/:id/messages` | Yes | Owner | Reply in own thread; blocked when closed |

Categories: `bug`, `account_login`, `security`, `content_not_loading`, `other`.
Context accepts only `route`, `app_version`, `browser`, `os`, `time`,
`last_error_id`; the backend sanitizes the route and drops unknown fields.
`security` reports are forced to priority `high` (or `urgent`).

### Content reports (`/api/moderation`) (#161)

What members report to the admins; bugs go to the developers through `/api/reports`. `kind` is `post`,
`message` or `user`. A private message can only be reported by the member who received it, and the admins
then see that message only. The queue hides reports about oneself, and shows reports about an admin or a
developer to developers only.

| Method | Route | Auth | Who | Description |
|---|---|---|---|---|
| POST | `/reports` | Yes | Any | `{ kind, target_id, reason }`; 20 per hour, one per member and target |
| GET | `/reports` | Yes | admin/developer | `{ items, has_more }`, one item per target, oldest first, 50 at most |
| POST | `/reports/:kind/:id/resolve` | Yes | admin/developer | `{ action }`: `dismiss`, `remove` or `suspend` (the author). The last two need a 2FA code from the last 5 minutes. Recorded as `moderation.report.<action>`, then the reports are deleted |

### Dev Reports (`/api/dev/reports`) (#186)

Developer-only (`report:manage`); admins have no access, including for security
reports. Report content is encrypted and internal notes are never returned to
reporters.

| Method | Path | Auth | Role | Description |
|--------|------|------|------|-------------|
| GET | `/assignees` | Yes | developer | List developer accounts for assignment |
| GET | `/` | Yes | developer | Canonical inbox with `?status=&category=&priority=&assignee=` filters |
| GET | `/:id` | Yes | developer | Report detail with duplicate group, messages, internal notes, events, attachments; audits security views |
| PATCH | `/:id` | Yes | developer | Update `{ status?, priority?, assignee_id?, github_issue_url?, closed_reason? }` on canonical report; propagates status to duplicates |
| POST | `/:id/messages` | Yes | developer | Public reply `{ body, include_linked? }`; copies/notifies linked duplicates |
| POST | `/:id/notes` | Yes | developer | Add encrypted internal note `{ body }` |
| POST | `/:id/merge` | Yes | developer | Merge `{ canonical_id }` as duplicate (same category security class only) |

Statuses: `received`, `in_progress`, `resolved`, `closed`; priorities: `low`,
`normal`, `high`, `urgent`. `github_issue_url` is validated GitHub issue URL,
stored only. Push/socket notifications carry no report content; socket events
go to each user's own room and clients refetch via REST.

### Audit log (`/api/dev/audit`) (#185)

Developer-only (`audit:read`). Newest first, details and IP decrypted.

| Method | Path | Auth | Role | Description |
|--------|------|------|------|-------------|
| GET | `/` | Yes | developer | `?action=&actor=&target=&from=&to=&before=&limit=`. `action=auth` also matches `auth.login.failed`; `actor` and `target` take a reference or an id; dates are ISO; `before` is the id of the last entry received |
| GET | `/security` | Yes | developer | `?days=` (1 to 30, 7 by default): counts of failed logins, locks, new devices and rate limits, with the accounts and addresses that failed most |
| GET | `/export` | Yes | developer | Same filters, as CSV (10,000 rows at most). Needs a 2FA code from the last 5 minutes and is recorded as `audit.export` |

### Announcement and maintenance (`/api/dev/site`) (#185)

| Method | Route | Role | Description |
|---|---|---|---|
| GET | `/api/site` | public | `{ announcement, maintenance }`: a message, or `null` when off |
| PUT | `/api/dev/site/:name` | developer (`site:manage`) | `{ message }`, 300 characters at most. `name` is `announcement` or `maintenance` |
| DELETE | `/api/dev/site/:name` | developer (`site:manage`) | Turns it off |

Changes need a 2FA code from the last 5 minutes, are recorded as `site.notice.set` / `site.notice.clear`, and
reach open pages through the `site:notices` socket event. During maintenance, everyone but developers gets
`503 { error, code: "MAINTENANCE" }`; login stays open so that developers can end it.

### Dashboard (`/api/dev/status`) (#185)

`GET /`, developer-only (`system:read`): API version, commit, uptime and memory; database state and size;
members, active members and open reports; share of the Neon and Cloudinary quotas. Each part has a
`state` (`ok`, `off` when not configured, `error`), so one outage does not hide the rest.

### Moderation (`/api/dev/moderation`) (#185)

Developer-only (`content:moderate`). `:kind` is `post` or `message` (global chat). Private messages are never
listed or removed.

| Method | Route | Description |
|---|---|---|
| GET | `/:kind` | `{ items, has_more }`, newest first, `?limit=` (50 at most) and `?before=<id>` |
| POST | `/:kind/:id/remove` | `{ reason }`, required. Needs a 2FA code from the last 5 minutes and is recorded as `moderation.<kind>.remove` |

### Members, for developers (`/api/dev/users`) (#185)

Developer-only (`user:sessions`). Search stays on `GET /api/admin/users`.

| Method | Path | Auth | Role | Description |
|--------|------|------|------|-------------|
| GET | `/:id` | Yes | developer | Account and active sessions (device, IP, dates). Recorded as `user.sessions.view` |
| DELETE | `/:id/sessions` | Yes | developer | Signs the member out everywhere. Fresh 2FA code, recorded as `user.sessions.revoke` |
| DELETE | `/:id/sessions/:sid` | Yes | developer | Closes one session. Same checks |

### Admin (`/api/admin`)

| Method | Path | Auth | Role | Description |
|--------|------|------|------|-------------|
| GET | `/stats` | Yes | admin | Platform stats (users, messages, by_role) |
| GET | `/users?q=&role=&limit=&offset=` | Yes | admin | List users with search and role filter (max 200) |
| PATCH | `/users/:id/role` | Yes | admin | Change user role |
| PATCH | `/users/:id/email` | Yes | admin | Change user email |
| DELETE | `/users/:id` | Yes | admin | Delete user (cannot delete self) |
| GET | `/next-pseudo` | Yes | admin | Get next sequential pseudo (new_userX) |
| POST | `/invitations` | Yes | admin | Generate single invitation code (student/teacher, 7d expiry) |
| POST | `/invitations/bulk` | Yes | admin | Bulk generate up to 1000 codes (batch INSERT) |
| GET | `/invitations?limit=&offset=` | Yes | admin | List invitations (max 200) |
| DELETE | `/invitations/:id` | Yes | admin | Delete invitation |

### Account (`/api/account`) (#183)

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| POST | `/api/account/export` | Yes | The member's own data as a JSON file. Body: `{ "password" }`, plus a fresh 2FA code when enrolled. 5 per hour, shared with the route below |
| POST | `/api/account/deactivation` | Yes | Hides the account and signs it out everywhere; logging in brings it back. Same body and checks |
| POST | `/api/account/deletion` | Yes | Hides the account and erases it after 30 days. Same body and checks |
| POST | `/api/account/deletion/cancel` | Yes | Brings the account back; the only thing it can do once logged in again |

### Push Notifications (`/api/push`)

| Method | Path | Auth | Role | Description |
|--------|------|------|------|-------------|
| POST | `/subscribe` | Yes | Any | Subscribe to push notifications |
| DELETE | `/subscribe` | Yes | Any | Unsubscribe |
| GET | `/notifications` | Yes | Any | Get last 50 push notifications |
| PATCH | `/notifications/read` | Yes | Any | Mark notifications as read |
| GET | `/notifications/unread-count` | Yes | Any | Get unread push notification count |

### Pings (`/api/pings`)

| Method | Path | Auth | Role | Description |
|--------|------|------|------|-------------|
| POST | `/` | Yes | Any | Send ping to another user (cannot ping self) |
| GET | `/` | Yes | Any | Get all pings (sent and received) |
| PATCH | `/:id/accept` | Yes | receiver | Accept a pending ping |
| PATCH | `/:id/refuse` | Yes | receiver | Refuse a pending ping |

### Health & Misc

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/health` | No | Health check `{ status: "ok", time: Date }` |
| GET | `/api/push/vapid-key` | No | Get VAPID public key |
| GET | `/uploads/*` | No | Static file serving (avatars, chat only; report screenshots are private via `/api/reports/attachments/:id`) 7d cache |

---

## Database Tables Reference

| Table | Purpose | Key columns |
|-------|---------|-------------|
| `users` | User accounts | id, ref (UNIQUE), pseudo (UNIQUE), email, password (bcrypt), role (ENUM), avatar, ues (TEXT[]), first_login |
| `messages` | Chat messages | id, sender_id, receiver_id, content, is_global, seen, seen_at |
| `global_chat_read` | Per-user global chat read tracking | user_id (PK), last_read_msg_id |
| `push_subscriptions` | Web Push endpoints | user_id, endpoint (UNIQUE combo), auth_key, p256dh_key |
| `push_notifications` | Persistent notification history | user_id, type, title, body, data (JSONB), is_read |
| `supports` | External resource links | id, ue, label, url (https://), author_id |
| `suggestions` | BDE suggestions | id, student_id, titre, contenu, anonyme, statut, justification |
| `announcement_reactions` | Announcement reactions | announcement_id, user_id (UNIQUE), reaction_type |
| `invitations` | Registration codes | code (UNIQUE), role, max_uses, use_count, expires_at, created_by |
| `password_reset_tokens` | Password reset | user_id, token_hash (SHA-256), expires_at, used_at |
| `sessions` | Revocable refresh sessions | id (UUID), user_id, refresh_token_hash, previous_refresh_token_hash, csrf_token_hash, token_version, user_agent, ip, created_at, last_used_at, expires_at, revoked_at, revoked_reason |
| `pings` | Peer-to-peer pings | sender_id, receiver_id, status (pending/accepted/refused) |
| `chat_favorites` | Favorite contacts | user_id, contact_id (PK combo) |
| `user_blocks` | Blocked members | blocker_id, blocked_id (PK combo), created_at |
| `reports` | Unified user reports | id, reporter_id, category, description (encrypted), context (JSONB), status, priority, assignee_id, github_issue_url, duplicate_of_id, merged_at, closed_reason, created_at, updated_at, resolved_at, closed_at, origin |
| `content_reports` | Open reports about content or members | id, reporter_id, kind, target_id, author_id, reason (encrypted), content (encrypted copy), created_at |
| `report_messages` | Public reporter/dev thread | id, report_id, author_id, author_side, author_role, body (encrypted), copied_from_id, created_at |
| `report_internal_notes` | Developer-only notes | id, report_id, author_id, body (encrypted), created_at |
| `report_events` | Reporter-visible timeline | id, report_id, type (created/status_changed/merged), actor_id, from_status, to_status, created_at |
| `report_attachments` | Private report screenshots/drafts | id, report_id (NULL for drafts), uploader_id, storage_key, mime_type, size_bytes, created_at, expires_at |
