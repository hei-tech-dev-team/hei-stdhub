const db = require("../db");

/** Why `from` cannot contact `to` in private, or null. The blocked member is not told who blocked whom. */
async function contactRefusal(from, to) {
  const { rows } = await db.query(
    "SELECT blocker_id FROM user_blocks WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1)",
    [from, to],
  );
  if (!rows.length) return null;
  return rows.some((r) => r.blocker_id === from)
    ? "Vous avez bloqué ce membre. Débloquez-le depuis son profil pour le contacter."
    : "Vous ne pouvez pas contacter ce membre.";
}

module.exports = { contactRefusal };
