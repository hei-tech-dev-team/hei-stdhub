-- Processed BDE suggestions are archived instead of deleted (#187).
ALTER TABLE suggestions ADD COLUMN IF NOT EXISTS archived_at TIMESTAMP NULL;
