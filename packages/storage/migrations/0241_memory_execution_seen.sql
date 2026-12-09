-- pibot:compatible
-- How often an execution-event memory candidate was seen per Bot (a hash only, never the text),
-- so a one-off failure or rejection does not become a card; a repeated one does.
CREATE TABLE IF NOT EXISTS memory_execution_seen (
  bot_id TEXT NOT NULL,
  key_hash TEXT NOT NULL,
  seen_count INTEGER NOT NULL DEFAULT 0 CHECK(seen_count >= 0),
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (bot_id, key_hash)
);
CREATE INDEX IF NOT EXISTS memory_execution_seen_at ON memory_execution_seen(last_seen_at);
