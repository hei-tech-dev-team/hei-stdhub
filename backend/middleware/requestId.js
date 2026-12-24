const crypto = require("crypto");

/** Adds a correlation id to every response so clients can reference the last error. */
module.exports = function requestId(req, res, next) {
  const id = crypto.randomUUID();
  req.id = id;
  res.setHeader("X-Request-Id", id);
  next();
};
