// Every primary key is a UUID (db/schema.sql). Ids from the client are checked
// before they reach a query, so a malformed one is a 400, never a 500.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isUuid = (value) => typeof value === "string" && UUID.test(value);

/** Makes the router answer 400 when one of these route params is not a UUID. */
function uuidParams(router, ...names) {
  for (const name of names)
    router.param(name, (req, res, next, value) =>
      isUuid(value) ? next() : res.status(400).json({ error: "Identifiant invalide." }),
    );
}

module.exports = { isUuid, uuidParams };
