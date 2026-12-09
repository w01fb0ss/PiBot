-- pibot:compatible
CREATE TABLE IF NOT EXISTS memory_semantic_settings (
  id INTEGER PRIMARY KEY CHECK(id=1),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
  prompt_state TEXT NOT NULL DEFAULT 'pending' CHECK(prompt_state IN ('pending','offered','resolved')),
  source TEXT NOT NULL DEFAULT 'builtin' CHECK(source IN ('builtin','ollama')),
  model TEXT,
  model_key TEXT
);
INSERT OR IGNORE INTO memory_semantic_settings(id) VALUES (1);

CREATE TABLE IF NOT EXISTS memory_embeddings (
  memory_id TEXT PRIMARY KEY REFERENCES scoped_memories(id) ON DELETE CASCADE,
  model_key TEXT NOT NULL,
  dimensions INTEGER NOT NULL CHECK(dimensions BETWEEN 1 AND 4096),
  vector BLOB NOT NULL CHECK(length(vector)=dimensions*4)
);

CREATE TABLE IF NOT EXISTS memory_embedding_pending (
  memory_id TEXT PRIMARY KEY REFERENCES scoped_memories(id) ON DELETE CASCADE
);
INSERT OR IGNORE INTO memory_embedding_pending SELECT id FROM scoped_memories WHERE archived_at IS NULL;
CREATE TRIGGER IF NOT EXISTS memory_embedding_add AFTER INSERT ON scoped_memories
WHEN NEW.archived_at IS NULL BEGIN
  INSERT OR IGNORE INTO memory_embedding_pending VALUES (NEW.id);
END;
CREATE TRIGGER IF NOT EXISTS memory_embedding_edit AFTER UPDATE OF text,archived_at ON scoped_memories
WHEN OLD.text IS NOT NEW.text OR OLD.archived_at IS NOT NEW.archived_at BEGIN
  DELETE FROM memory_embeddings WHERE memory_id=OLD.id;
  DELETE FROM memory_embedding_pending WHERE memory_id=OLD.id;
  INSERT OR IGNORE INTO memory_embedding_pending SELECT NEW.id WHERE NEW.archived_at IS NULL;
END;
