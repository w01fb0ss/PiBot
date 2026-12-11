-- pibot:compatible
-- Access tokens a routine may keep using after the person chose "Always allow for this routine"
-- on a card whose command used them. A grant holds the token's name and the revision of its value
-- at that moment, never the value; a changed value asks again. Kept apart from routine_preauth
-- because the previous release parses those rows strictly and refuses secret scopes, while it
-- ignores a table it does not know.
CREATE TABLE IF NOT EXISTS routine_secret_grants (
  id TEXT PRIMARY KEY,
  routine_id TEXT NOT NULL REFERENCES routines(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  revision INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS routine_secret_grants_active
  ON routine_secret_grants(routine_id, name) WHERE revoked_at IS NULL;
