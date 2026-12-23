const { z } = require("zod");
const { isUuid } = require("../services/ids");
const { LIMITS } = require("../../shared/limits");

// Used when a schema gives no message of its own.
const defaultMessage = (issue) => {
  const field = issue.path?.length ? `Le champ ${issue.path.join(".")}` : "La requête";
  if (issue.code === "too_big" && issue.origin === "string")
    return `${field} est trop long (${issue.maximum} caractères max).`;
  if (issue.code === "invalid_type" && issue.input === undefined) return `${field} est requis.`;
  return `${field} est invalide.`;
};

/**
 * Checks req.params, req.query and req.body against zod schemas (#140) and
 * replaces them with the parsed values: unknown fields are dropped, texts are
 * trimmed. Answers 400 `{ error }`, the format of every API error.
 * Place it after `auth` / `requirePermission`, before limiters reading the body.
 *
 * Usage: validate({ body: { content: text(2000), receiver_id: uuid().nullish() } })
 */
function validate(shapes) {
  const schemas = Object.entries(shapes).map(([part, shape]) => [
    part,
    shape instanceof z.ZodType ? shape : z.object(shape),
  ]);
  const middleware = (req, res, next) => {
    for (const [part, schema] of schemas) {
      const result = schema.safeParse(req[part] ?? {}, { error: defaultMessage });
      if (!result.success) return res.status(400).json({ error: result.error.issues[0].message });
      // req.query is a getter in Express 5: a plain assignment is ignored.
      Object.defineProperty(req, part, { value: result.data, writable: true, configurable: true, enumerable: true });
    }
    next();
  };
  middleware.validates = Object.keys(shapes);
  return middleware;
}

/** Any string. `error` only covers a missing value: too long keeps its own message. PostgreSQL cannot store NUL. */
const str = (max, error) =>
  z.string({ error: (issue) => (issue.code === "invalid_type" ? error : undefined) }).max(max).refine((v) => !v.includes("\0"), "Caractère non autorisé.");

/** Trimmed, non-empty text. */
const text = (max, error) => str(max, error).trim().min(1, { error });

/** Lowercased address. `error` is the message when it is missing. */
const email = (error) =>
  text(LIMITS.email, error).toLowerCase().refine((v) => z.email().safeParse(v).success, "Email invalide.");

const uuid = (error) => z.string({ error }).refine(isUuid, "Identifiant invalide.");

/** Number from a query or a form: the default when unusable, capped at `max`. */
const count = (min, max, fallback) =>
  z.coerce.number().int().min(min).catch(fallback).transform((n) => Math.min(n, max));

/** Query of a paginated list. */
const page = { limit: count(1, 200, 50), offset: count(0, Number.MAX_SAFE_INTEGER, 0) };

module.exports = { validate, z, str, text, email, uuid, count, page };
