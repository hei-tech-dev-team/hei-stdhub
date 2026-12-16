/**
 * Rejects string body fields longer than their limit with one consistent 400
 * (#140). Usage: maxLength({ content: 2000, label: 150 }).
 * Non-string values are left to the route's own validation.
 */
module.exports = function maxLength(limits) {
  return (req, res, next) => {
    for (const [field, max] of Object.entries(limits)) {
      const value = req.body?.[field];
      if (typeof value === "string" && value.length > max)
        return res.status(400).json({ error: `Le champ ${field} est trop long (${max} caractères max).` });
    }
    next();
  };
};
