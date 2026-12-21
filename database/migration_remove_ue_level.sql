-- Course units are shared by the whole tribe: no year/level (#177).
ALTER TABLE custom_ues DROP COLUMN IF EXISTS level;
