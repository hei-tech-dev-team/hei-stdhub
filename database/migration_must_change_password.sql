-- Admin-created accounts get a random one-time password that must be changed
-- before anything else (#128).
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;
