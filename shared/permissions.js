/**
 * Central RBAC model shared by backend (Express middleware) and frontend
 * (React display conditions).
 *
 * Conventions: CommonJS, vanilla JS, 2-space indent, double quotes,
 * deny-by-default, zero external dependencies.
 *
 * Role hierarchy (strict): dev > admin > bde / teacher > student
 * Permissions derived from actual route implementations in `backend/routes/*`.
 */

// Strict hierarchy: developer > admin > (bde | teacher) > student.
// Ordering of keys is meaningless; decisions use explicit ranks.
const ROLE_RANK = {
  student: 0,
  teacher: 1,
  bde: 1,
  admin: 2,
  developer: 3,
};

// Known roles. An unknown role resolves to false (deny by default).
const KNOWN_ROLES = Object.keys(ROLE_RANK);

// Actions gated by ownership as soon as the caller supplies an ownership
// context ({ ownerId, userId } or { postAuthorId, userId }): only the owner
// (or a privileged role: admin / developer) may proceed. Without such a
// context the plain role rule applies (e.g. routes whose handlers enforce
// ownership themselves through SQL).
const OWNERSHIP_GATED = new Set([
  "post:edit",
  "post:delete",
  "comment:edit",
  "comment:delete",
  "message:delete",
  "support:delete",
]);

// Explicit permissions, sourced from existing routes (`routes/*`) and
// existing middlewares (`developerOnly`, `developerOrAdmin`, inline `adminOnly`).
const ACTIONS = new Map();

// ---------------------------------------------------------------------------
// Definition helpers
// ---------------------------------------------------------------------------

/**
 * Allow all roles at or above `minRoleName`.
 */
function addMinRole(actionKey, minRoleName) {
  ACTIONS.set(actionKey, { mode: "minRole", minRoleName });
}

/**
 * Allow only the listed roles.
 */
function addRoles(actionKey, roleList) {
  ACTIONS.set(actionKey, { mode: "roles", roles: new Set(roleList) });
}

// ---------------------------------------------------------------------------
// Permission definitions (aligned with actual route implementations)
// ---------------------------------------------------------------------------

// ============ MESSAGE (routes/messages.js) ============
// Any authenticated user can send/read/react to messages
addMinRole("message:send", "student");
addMinRole("message:read", "student");
addMinRole("message:seen", "student");
addMinRole("message:unread", "student");
addMinRole("message:react", "student");
addMinRole("message:delete", "student"); // ownership enforced by can() when a context is supplied
addMinRole("message:attachment", "student");
addMinRole("message:favorites", "student");

// ============ POST (routes/post.js) ============
// Posts: any authenticated user can read/create
addMinRole("post:read", "student");
addMinRole("post:create", "student");
// Announcements: only admin, bde, teacher can create
addRoles("post:create:announcement", ["admin", "bde", "teacher"]);
// Edit/delete: owner OR admin/developer (ownership enforced by can()
// as soon as a context is supplied)
addMinRole("post:edit", "student");
addMinRole("post:delete", "student");

// Reactions: any authenticated user
addMinRole("post:reaction", "student");

// ============ COMMENT (routes/post.js - comments would be here or separate) ============
// Any authenticated user can create/read comments
addMinRole("comment:create", "student");
addMinRole("comment:read", "student");
// Edit/delete: owner OR admin/developer (ownership enforced by can()
// when a context is supplied)
addMinRole("comment:edit", "student");
addMinRole("comment:delete", "student");
// Post author can moderate (delete/hide) comments on their own post
addMinRole("comment:moderate", "student");
addMinRole("comment:hide", "student");

// ============ SUGGESTION (routes/suggestions.js) ============
// Create: student, teacher, admin
addRoles("suggestion:create", ["student", "teacher", "admin"]);
// Read/review: bde only
addRoles("suggestion:read", ["bde"]);
addRoles("suggestion:review", ["bde"]); // change status / add justification
addRoles("suggestion:confirm", ["bde"]); // confirm all & publish the announcement
addRoles("suggestion:report", ["bde", "admin"]); // generate PDF report
addRoles("suggestion:author", ["developer"]); // reveal an anonymous author, audited (abuse only)

// ============ REPORTS (routes/reports.js, routes/devReports.js) ============
// Users only ever read their own reports in the route handlers.
addMinRole("report:create", "student");
addMinRole("report:read", "student");
// The dev console is developer-only; admins never see security reports.
addRoles("report:manage", ["developer"]);

// ============ AUDIT LOG (routes/devAudit.js) ============
addRoles("audit:read", ["developer"]);

// ============ DASHBOARD (routes/devStatus.js) ============
addRoles("system:read", ["developer"]);

// ============ ANNOUNCEMENT AND MAINTENANCE (routes/devSite.js) ============
addRoles("site:manage", ["developer"]);

// ============ MODERATION (routes/moderation.js, routes/devModeration.js) ============
addMinRole("content:report", "student");
addRoles("content:review", ["admin", "developer"]); // act on what members reported
// Browse and remove any public content, reported or not.
addRoles("content:moderate", ["developer"]);

// ============ PING (routes/pings.js) ============
// Any authenticated user
addMinRole("ping:send", "student");
addMinRole("ping:read", "student");
addMinRole("ping:accept", "student");
addMinRole("ping:refuse", "student");

// ============ PUSH (routes/push.js) ============
// Any authenticated user
addMinRole("push:subscribe", "student");
addMinRole("push:unsubscribe", "student");
addMinRole("push:notifications:list", "student");
addMinRole("push:notifications:markRead", "student");
addMinRole("push:notifications:unreadCount", "student");

// ============ SUPPORTS (routes/supports.js) ============
// Read: public (no auth)
// Create/delete: teacher + admin
addRoles("support:read", ["student", "teacher", "admin", "bde", "developer"]); // public GET
addRoles("support:create", ["teacher", "admin"]);
addRoles("support:delete", ["teacher", "admin"]); // teachers: own links only (ownership context)

// ============ CUSTOM UES (routes/custom-ues.js) ============
// Read: public
addRoles("customUe:read", ["student", "teacher", "admin", "bde", "developer"]);
// Create/delete: admin + developer (via requirePermission)
addRoles("customUe:create", ["admin", "developer"]);
addRoles("customUe:delete", ["admin", "developer"]);

// ============ USER ACCOUNTS (routes/auth.js, routes/messages.js) ============
// Basic user info readable by any authenticated user: own account
// (GET /auth/me), public profiles (GET /auth/user/:ref) and the chat
// directory (GET /messages/search, GET /messages/contacts).
addMinRole("user:read", "student");
// Self-service account edits (profile, password, avatar) — the handlers
// only ever target the caller's own row.
addMinRole("user:edit", "student");
addMinRole("user:block", "student"); // no private message or ping between the two (#161)

// ============ ADMIN PANEL (routes/admin.js) ============
// Enumerate the whole user base / invitations (admin panel listing, stats).
addRoles("user:list", ["admin", "developer"]);
// Modify another account (role, email): admin + developer, with the
// fine-grained privileged-target rules kept in the route handler
// (loadManageableTarget).
addRoles("user:manage", ["admin", "developer"]);
addRoles("user:delete", ["developer"]); // erases someone for good; admins can suspend (#183)
addRoles("user:inviteCreate", ["admin", "developer"]);
addRoles("user:inviteBulkCreate", ["admin", "developer"]);
// UE assignment: admin only (inline adminOnly middleware)
addRoles("user:ueAssign", ["admin"]);
// Role upgrade to bde: admin + developer
addRoles("user:roleUpgrade", ["admin", "developer"]);
// Removing someone's second factor: developer only (#181)
addRoles("user:twoFactorReset", ["developer"]);
// Where someone is signed in, and signing them out: developer only (routes/devUsers.js, #185)
addRoles("user:sessions", ["developer"]);

// ============ BDE KANBAN (server.js socket handlers) ============
// Only bde can join bde room and broadcast updates
addRoles("bde:kanban:join", ["bde"]);
addRoles("bde:kanban:update", ["bde"]);

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Returns whether `user` may perform `action` on `resource` within the
 * optional `context`. Always returns a boolean (deny by default).
 *
 * @param {object|null} user
 * @param {string} action   e.g. "post:edit", "user:delete",
 *                          "user:delete"
 * @param {string} resource Targeted resource, used by ownership/moderation checks,
 *                          e.g. "post", "comment", "message".
 * @param {object} [context] Extra context used by ownership/moderation rules:
 *                          - { ownerId, userId } for self-content actions
 *                          - { postAuthorId, userId } for post-author comment moderation
 *
 *                          For ownership-gated actions (see OWNERSHIP_GATED),
 *                          supplying an ownership context restricts the
 *                          decision to the owner or a privileged role
 *                          (admin / developer).
 * @returns {boolean}
 */
// Ids are UUID strings (db/schema.sql); an empty or non-string id owns nothing.
const isId = (value) => typeof value === "string" && value !== "";

function can(user, action, resource, context = {}) {
  if (!user || typeof user !== "object") return false;
  if (typeof action !== "string") return false;
  if (typeof resource !== "string") return false;

  // Without their second factor, admins and developers act as students (#181).
  const role = needsTwoFactor(user) ? "student" : user.role;
  if (typeof role !== "string") return false;
  if (!KNOWN_ROLES.includes(role)) return false;

  const rule = ACTIONS.get(action);
  if (!rule) return false; // unknown action => deny

  // Ownership gate: when an ownership context is supplied for an ownership
  // action, only the owner (or a privileged role) passes.
  if (hasOwnershipContext(context) && OWNERSHIP_GATED.has(action)) {
    const isOwner =
      isId(context.ownerId) && context.ownerId === context.userId;
    if (!isOwner && roleRank(role) < roleRank("admin")) return false;
  }

  switch (rule.mode) {
    case "minRole": {
      return roleRank(role) >= roleRank(rule.minRoleName);
    }
    case "roles": {
      return rule.roles.has(role);
    }
    default:
      return false;
  }
}

/**
 * Ownership variant: returns true when the role is generically allowed on the
 * resource AND the action targets content owned by the user.
 *
 * Used for `post:edit`, `post:delete`, `comment:edit`, `comment:delete`,
 * `message:delete`.
 *
 * @param {object} user
 * @param {string} action
 * @param {string} resource
 * @param {object} context { ownerId: string, userId: string }
 * @returns {boolean}
 */
function canOwn(user, action, resource, context) {
  if (context == null) return false;
  const ownerId = context.ownerId;
  const userId = context.userId;
  if (ownerId == null || userId == null) return false;

  const isOwner =
    isId(ownerId) && ownerId === userId;

  if (!isOwner) return false;
  return can(user, action, resource, context);
}

/**
 * Post-author moderation: the author of a post may delete or hide comments
 * attached to their own post, even when the comment has a different author.
 *
 * Relevant actions: `comment:delete` and `comment:hide`.
 *
 * @param {object} user
 * @param {string} action   "comment:delete" or "comment:hide"
 * @param {string} resource "comment"
 * @param {object} context  { postAuthorId: number, userId: number }
 * @returns {boolean}
 */
function canModerateCommentOnOwnPost(user, action, resource, context) {
  if (context == null) return false;
  const postAuthorId = context.postAuthorId;
  const userId = context.userId;
  if (postAuthorId == null || userId == null) return false;

  const isPostAuthor =
    isId(postAuthorId) && postAuthorId === userId;
  if (!isPostAuthor) {
    // An admin/dev may also moderate, even on a post that is not theirs.
    const role = user.role;
    if (role === "admin" || role === "developer") {
      return can(user, action, resource, context);
    }
    return false;
  }

  // Accepted in "post-author moderation" mode:
  // comment deletion and hiding.
  if (action === "comment:delete" || action === "comment:hide") {
    return true;
  }

  return false;
}

/** True for an account that must turn on its second factor to use its role (#181). */
function needsTwoFactor(user) {
  return user?.two_factor === false && (user.role === "admin" || user.role === "developer");
}

// Internal helpers.

function roleRank(roleName) {
  const rank = ROLE_RANK[roleName];
  // Unknown role: -1 so any valid minRole (>= 0) rejects it.
  return rank == null ? -1 : rank;
}

// True when the caller supplied an ownership context (either key present).
function hasOwnershipContext(context) {
  return (
    context != null &&
    (Object.prototype.hasOwnProperty.call(context, "ownerId") ||
      Object.prototype.hasOwnProperty.call(context, "postAuthorId"))
  );
}

// ---------------------------------------------------------------------------
// Export (dual CommonJS / ES Module compatible)
// ---------------------------------------------------------------------------

module.exports = { can, canOwn, canModerateCommentOnOwnPost, needsTwoFactor, ROLE_RANK };