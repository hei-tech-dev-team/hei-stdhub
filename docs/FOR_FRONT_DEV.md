# Frontend — FOR_FRONT_DEV

## Structure

```
frontend/src/
├── main.jsx                    # React entry, push notification fetch + mark read
├── App.jsx                     # Router with ProtectedRoute, AdminRoute, BDERoute guards
├── index.css                   # Tailwind + custom glassmorphism/card/animation styles
├── api/
│   └── axios.js                # Axios instance + auth interceptor (401 redirect skip auth routes)
├── context/
│   └── AuthContext.jsx          # Auth provider (login, register, logout, token verify on mount)
├── socket.js                   # Socket.IO client singleton (lazy connect, JWT auth, reconnect)
├── push.js                     # Push subscription helpers (VAPID, subscribe, unsubscribe)
├── utils/
│   ├── roleFilter.js           # expandRoleFilter, determineRegisterRole, validateRegisterEmail
│   ├── lastError.js            # Stores the X-Request-Id of the last failed API call
│   ├── reportContext.js        # Sanitized route + whitelisted report context
│   ├── reportUi.js             # Category/status/priority labels and date formatting
│   └── shake.js                # Shake-to-report storage, iOS permission, motion detector
├── assets/
│   └── logos.js                # HEI_WHITE_LOGO, HEI_BLUE_LOGO
├── pages/                      # Page components (including reports)
└── components/
    ├── layout/                 # Sidebar, Navbar
    ├── reports/                # ReportEntryPoints, ReportSettingsCard, AuthedImage, ReportContentModal, ReportQueue
    ├── dashboard/              # StudentHome, TeacherHome, AdminHome
    ├── chat/                   # ChatLayout, ContactList, MessagePanel, useLongPress, chat-utils
    ├── archives/               # ArchiveGrid, ArchiveCard
    └── ui/                     # Avatar, Badge, OnboardingModal, UserAvatar, GlassDomeLogo, JarvisScanAnimation, WaveAnimation
```

---

## Route Table

| Path | Component | Guard |
|------|-----------|-------|
| `/login` | LoginPage | none |
| `/register` | RegisterPage | none |
| `/forgot-password` | ForgotPasswordPage | none |
| `/reset-password` | ResetPasswordPage | none |
| `/` | HomePage | ProtectedRoute |
| `/archives` | ArchivesPage | ProtectedRoute |
| `/chat` | ChatPage | ProtectedRoute |
| `/suggestions` | SuggestionPage | ProtectedRoute |
| `/bde` | BDEPage | BDERoute (bde only) |
| `/admin` | AdminPage | AdminRoute (admin only) |
| `/profile` | ProfilePage | ProtectedRoute |
| `/profile/:ref` | UserProfilePage | ProtectedRoute |
| `/reports` | ReportsPage | ProtectedRoute |
| `/reports/new` | NewReportPage | ProtectedRoute |
| `/reports/:id` | ReportDetailPage | ProtectedRoute |
| `/dev/reports` | DevReportsPage | DevReportRoute (`report:manage`) |
| `/dev/reports/:id` | DevReportsPage | DevReportRoute (`report:manage`) |
| `/dev/moderation` | DevModerationPage | DevModerationRoute (`content:moderate`) |
| `/dev/site` | DevSitePage | DevSiteRoute (`site:manage`) |
| `/dev/status` | DevStatusPage | DevStatusRoute (`system:read`) |
| `/dev/users`, `/dev/users/:id` | DevUsersPage | DevUsersRoute (`user:sessions`) |
| `/dev/security` | DevSecurityPage | DevAuditRoute (`audit:read`) |
| `/dev/audit` | DevAuditPage | DevAuditRoute (`audit:read`) |
| `/ping-box` | PingBoxPage | ProtectedRoute |
| `/std-news` | STDnewsPage | ProtectedRoute |

---

## Key Files

### `main.jsx` — Entry Point
- React 19 StrictMode root render
- Workbox service worker registration (`/sw.js`) for PWA precache/offline support
- On mount: fetches `GET /push/notifications`, marks them read via `PATCH /push/notifications/read`

### `App.jsx` — Router & Guards
- `ProtectedRoute`: loading→spinner, no user→redirect `/login`, else→children
- `AdminRoute`: loading→null, not admin→redirect `/`, else→children
- `BDERoute`: loading→null, not bde→redirect `/`, else→children
- `DevReportRoute`: developer-only (`report:manage`), otherwise redirects to `/` or `/profile?2fa=required`
- If `user.firstLogin`, renders `OnboardingModal` overlay
- Mounts `ReportEntryPoints` for authenticated users on every screen (global "…" menu + shake prompt)

### `api/tokenStore.js` — Session Secrets
- Access token kept **in memory only** (`accessToken`, `expiresAt`)
- CSRF token kept in `localStorage` under `hei_csrf` so tabs can share it
- `setSession()`, `clearSession()`, `getAccessToken()`, `getCsrfToken()`, `hasSessionHint()`, `isAccessTokenExpiringSoon()`
- `clearLegacyStorage()` removes the obsolete `hei_token` / `hei_user` keys

### `api/authApi.js` — Auth Client
- `/api/auth` proxy in production (same origin by default); local backend in development
- `withCredentials: true` for the `hei_refresh` cookie
- Request interceptor adds the Bearer token and `X-CSRF-Token` when available
- Used by login, register, refresh, logout, logout-all and password change so the cookie is set on the proxy origin

### `api/session.js` — Refresh Coordination
- `applyAuthResponse(data)` stores access token, expiry and CSRF token
- `refreshAccessToken()` uses a single in-flight promise to avoid parallel rotations
- `clearAuth()` wipes the local session

### `api/axios.js` — Axios Instance
- Base URL: `VITE_API_URL || "http://localhost:3001"` + `/api`
- Request interceptor: injects `Bearer <token>` from `tokenStore`
- Response interceptor: on 401 (non-auth routes), attempts one refresh and replays the request; on refresh failure, clears the session and redirects to `/login`
- Records `X-Request-Id` of failed responses via `utils/lastError.js`; cleared on logout (`session.js`) so report context can attach `last_error_id`

### `context/AuthContext.jsx` — Auth State
- On mount: reads `hei_csrf`, refreshes the session, loads the user; no token is read from `localStorage`
- `login(ref, password)`: `POST /auth/login`, stores access token in memory, triggers push subscribe
- `verifyLogin(challenge, code)`: second login step when `login` returns `two_factor_required`
- `twoFactor(action, body)`: profile actions on `/auth/2fa/*`; applies the new session when there is one
- `register(formData)`: `POST /auth/register`, stores access token in memory, triggers push subscribe
- `changePassword()`: `PATCH /password` on `authApi` (`/api/auth/password`), applies the replacement session returned by the server
- `logout()` / `logoutAll()`: stop push notifications on this browser (needs the session, so first), revoke server-side sessions, clear local state and socket
- Refreshes automatically when the access token is about to expire and handles `auth:session-revoked`
- `dismissOnboarding()`: sets firstLogin false

### `socket.js` — Socket.IO Client
- Lazy singleton: `getSocket()` creates connection on first call
- Auth via `handshake.auth.token` using the in-memory access token
- Transports: `["websocket", "polling"]`, 10s timeout
- On `auth:expired`: refreshes the access token and reconnects
- On `session:revoked`: clears the session, disconnects and redirects to `/login`
- `disconnectSocket()`, `refreshSocket()`, `onConnectionChange(listener)`
- Exports events: user:join, message:global/private, user:online/offline, message:seen, message:deleted, unread:update, typing:started/stopped, user:registered, report:updated, bde:drag-*, bde:update

### `push.js` — Push Notifications
- `subscribeToPush()`: checks support, gets VAPID key from `GET /push/vapid-key`, subscribes via PushManager, `POST /push/subscribe`
- `unsubscribeFromPush()`: gets subscription, `DELETE /push/subscribe`, unsubscribes
- `urlBase64ToUint8Array(base64)`: VAPID key converter

### `utils/roleFilter.js`
- `expandRoleFilter(role)`: `"student"` → `"student,bde"`, else unchanged
- `determineRegisterRole(inviteRole)`: the invitation code role always wins (identity)
- `validateRegisterEmail(email, role)`: student → `hei.xxx@gmail.com`, other → always true

---

## Pages

All four auth pages (`LoginPage`, `RegisterPage`, `ForgotPasswordPage`,
`ResetPasswordPage`) render through the shared `AuthShell` component
(flat full-screen navy/white split, `.auth-*` controls,
gold accents, single Quicksand font).

### `LoginPage.jsx`
- Single identifier field (ref or teacher/admin code) + password field, show/hide password, error/loading states
- Generic error message "Référence ou mot de passe incorrect." for any bad credential
- `handleSubmit`: calls `login()`, navigates to `/`

### `RegisterPage.jsx`
- Two-step: 1) verify invite code (`POST /auth/verify-invite`), 2) fill user details
- No role selector: the role comes from the code and is announced after verification
- Role-specific fields: teacher → UE selection (multi-select), student → ref/pseudo auto
- Password confirmation, email validation per role, pseudo availability checked on submit

### `ForgotPasswordPage.jsx`
- Email input → `POST /auth/forgot-password`
- 6-box code verification with staggered confirm animation → `POST /auth/forgot-password/verify-code`
- Receives reset token, navigates to `/reset-password?token=...`

### `ResetPasswordPage.jsx`
- 4 states: checking token, invalid, valid form, success
- `GET /auth/reset-password/:token` on mount
- `POST /auth/reset-password` with new password
- Auto-redirect to `/login` after 2.5s on success

### `HomePage.jsx`
- Role-based dashboard: teacher/admin→TeacherHome, student/bde→StudentHome

### `ArchivesPage.jsx`
- Navbar("Archives de cours") + ArchiveGrid
- UEs in a single list, no level grouping (#177); click opens side panel with support links

### `ChatPage.jsx`
- Dark gradient full-height background + ChatLayout

### `SuggestionPage.jsx`
- Title + content + anonymous toggle, character counters (20+ for content)
- `POST /suggestions`, auto-clear success after 4s

### `BDEPage.jsx` — Kanban Board
- 4 columns: Reçu (blue), Accepté (green), À discuter (orange), Refusé (red)
- Drag-and-drop (mouse + touch), real-time sync via Socket.IO
- Justification modal for refusal, confirm round posts to global chat
- `GET /suggestions`, `PATCH /suggestions/:id`, `POST /suggestions/confirm`
- Client-side PDF generation via jsPDF with navy/gold branding

### `AdminPage.jsx`
- Tabs: Users, Invitations, Annonces, Nouveau étudiant, UEs
- Users: paginated (50/page), search + role filter, role/email change, delete
- Invitations: paginated, create (single + bulk up to 1000), delete, copy to clipboard
- Stats: polling every 3s via `GET /admin/stats`
- New student registration: auto-generate STD ref, register via `POST /auth/register`

### `ProfilePage.jsx`
- Avatar upload (PATCH /auth/avatar), pseudo edit (PATCH /auth/profile), password change (PATCH /auth/password)
- Includes `ReportSettingsCard`: "Signaler un problème" link, shake-to-report toggle, and iOS motion permission request on explicit user gesture
- Glassmorphism redesign, staggered entrance animation, rotating border avatar, toast feedback

### Reports pages & components (#186)
- `NewReportPage.jsx`: category select, description counter, up to 3 screenshots uploaded to `/reports/attachments` and previewed via `AuthedImage`, collapsible context preview (`route`, app version, browser/OS, date, last error id), submit to `POST /reports`. Uses `location.state.from` captured by `ReportEntryPoints` so the reported route is the page the user came from.
- `ReportsPage.jsx`: "Mes signalements" list with category, status badge, excerpt, and date; links to detail/new report.
- `ReportDetailPage.jsx`: status timeline, description, private screenshots via authenticated blob, attached context, thread with dev team, reply form disabled when closed; listens to `report:updated` to refetch.
- `DevReportsPage.jsx`: developer inbox (status/category/priority/assignee filters) and detail panel with report info, screenshots, status/priority/assignee controls, GitHub issue link, close-for-abuse, public thread/reply with duplicate propagation option, internal notes, duplicate merge. Listens to `report:updated` and restricts merge candidates to same security class.
- `components/reports/ReportEntryPoints.jsx`: global fixed "…" button, dialog with "Signaler un problème", "Mes signalements", and "Console signalements" for developers; DeviceMotion shake detection with cooldown, ignores editable targets/hidden tabs/report form, opens confirmation sheet; Escape closes dialogs; ARIA dialog labels.
- `components/reports/ReportSettingsCard.jsx`: Profile entry point; manages local shake preference and iOS `DeviceMotionEvent.requestPermission()` on toggle.
- `components/reports/ReportContentModal.jsx`: reports a post, a message or a member to the admins (feed, chat, member profile).
- `components/reports/ReportQueue.jsx`: "Signalements" tab of the admin page.
- `components/reports/AuthedImage.jsx`: fetches `/reports/attachments/:id` as a blob with auth headers and exposes an object URL; avoids public `/uploads` URLs.
- `utils/reportContext.js`: `buildReportContext` whitelist, `sanitizeRoute` strips query/hash and masks UUID/ref/token segments, `describeClient` detects browser/OS, injects `__APP_VERSION__`.
- `utils/shake.js`: DeviceMotion permission helpers, persisted `hei_shake_report` preference (default enabled), `hei_shake_permission`, change events, threshold/window/cooldown detector.
- `utils/reportUi.js`: `CATEGORIES`, `STATUS_STEPS`, label/badge maps, `formatReportDate`.
- `utils/lastError.js`: stores the last failed request id header in memory/session storage as appropriate, cleared by `clearLastErrorId`.

### `UserProfilePage.jsx`
- View any user's public profile from `/profile/:ref`
- `GET /auth/user/:ref`, send ping via `POST /pings`

### `PingBoxPage.jsx`
- Two tabs: Received (accept/refuse) + Sent (pending/accepted/refused)
- `GET /pings`, `PATCH /pings/:id/accept`, `PATCH /pings/:id/refuse`

---

## Components

### `auth/AuthShell.jsx`
- Uniform shell for the 4 auth pages: full-screen two-panel split — flat
  navy brand panel (bold headline with gold accent line, gold-left-rule
  caption) and white form panel (mobile logo, title with gold
  full stop, content, footer slot). No gradients, blobs or glow shadows.
- Also exports `AuthBackLink` (back-to-login link used by forgot/reset)
- Pairs with `.auth-label / .auth-error / .auth-submit / .auth-foot` and
  `.auth-page .input-field` (flat fill fields, gold focus) in `index.css`

### `Sidebar.jsx`
- Role-based nav: full link set for everyone, Suggestions (student/teacher), BDE (bde), Admin (admin)
- Mobile hamburger drawer, active link highlighting
- Fetches pings + unread counts for badges

### `Navbar.jsx`
- Page title pill, profile button

### `StudentHome.jsx`

### `TeacherHome.jsx`

## `AdminHome.jsx`

### `ChatLayout.jsx`
- Manages contacts, messages, Socket.IO, push subscriptions
- Infinite scroll with cursor pagination (`before` param)
- Batch seen marking (`PATCH /messages/seen`)
- Favorites, unread counts, global read tracking
- `sendMessage`, `deleteMessage`, `loadOlderMessages`

### `ContactList.jsx`
- Contact sidebar with search, new conversation modal, online indicators, role badges, unread badges

### `MessagePanel.jsx`
- Grouped messages with date separators, file sharing (upload preview), image lightbox, emoji picker
- Infinite scroll, scroll-to-bottom button, delete confirmation
- `POST /messages/upload`, file download via fetch blob

### `chat-utils.js`
- `isSameDay`, `getDayDiff`, `formatTime`, `formatDateLabel`, `formatMessageTime`, `formatTooltipDate`
- `isFileMessage(content)`, `parseFileContent(content)` → `{ filename, url, isImage }`
- `shouldGroup(a, b)` — within 5 min gap

### `useLongPress.js`
- Custom hook for long-press gesture (touch + desktop), configurable delay, tap fallback

### `ArchiveGrid.jsx`
- UE grid grouped by year, side panel with support links (teachers can add/delete)
- `GET /supports/:ue`, `POST /supports`, `DELETE /supports/:id`

### `ArchiveCard.jsx`
- Single archive card with type badge, date, download link

### `StudentUpload.jsx`
- Homework form: pre-filled user info, group/UE/type selectors, file drag-drop or link

### `TeacherInbox.jsx`
- Paginated submission table (50/page), server-side search, type/UE filter, download links

### UI Components
- `Avatar.jsx` — Image with initial-letter fallback, sm/md/lg sizes
- `Badge.jsx` — Type badge (cours) with color coding
- `OnboardingModal.jsx` — 5-step wizard with floating particles, spring transitions, gold sparkle
- `UserAvatar.jsx` — Avatar with role badge overlay
- `GlassDomeLogo.jsx` — Animated glass dome SVG logo
- `JarvisScanAnimation.jsx` — Sci-fi scanning animation
- `WaveAnimation.jsx` — Animated wave SVG

---

## Styling (`index.css`)

### Key Classes
- `.sidebar-link / .sidebar-link-active` — Navigation link styles
- `.card` — White rounded card with padding
- `.badge-cours` — Type badge variants
- `.input-field` — Navy border + focus ring
- `.btn-primary / .btn-gold / .btn-danger / .btn-success` — Button variants
- `.glass / .glass-heavy / .glass-border / .glass-card` — Glassmorphism effects
- `.status-dot / .status-online / .status-offline` — Online indicators
- `.animate-message-in / .animate-fade-in / .animate-slide-up` — Animations
- `.touch-target` — Min 44px touch targets for mobile

### Tailwind Custom Theme (`tailwind.config.js`)
```js
colors: {
  navy: { DEFAULT: "#001948", dark: "#0A1A33" },
  gold: { DEFAULT: "#DFA408", light: "#F2C94C" },
  surface: "#F2F4F8",
  contact: "#D9DCE3",
}
fontFamily: { quicksand: ["Quicksand", "sans-serif"], fraunces: ["Fraunces", "serif"] }
boxShadow: {
  card: "0 2px 12px 0 rgba(0,25,72,0.08)",
  modal: "0 8px 32px 0 rgba(0,25,72,0.16)",
}
```
