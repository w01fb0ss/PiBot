-- pibot:compatible
CREATE TABLE IF NOT EXISTS memory_graph_dirty (
  scope TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY(scope,owner_id)
);
CREATE TABLE IF NOT EXISTS memory_graph_edges (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  source_id TEXT NOT NULL REFERENCES scoped_memories(id) ON DELETE CASCADE,
  target_id TEXT NOT NULL REFERENCES scoped_memories(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('revision','source','co_used','ownership','lexical','semantic','conflict')),
  weight REAL NOT NULL CHECK(weight>=0 AND weight<=1),
  CHECK(source_id<>target_id)
);
CREATE INDEX IF NOT EXISTS memory_graph_edges_owner ON memory_graph_edges(scope,owner_id,id);
CREATE INDEX IF NOT EXISTS memory_graph_edges_source ON memory_graph_edges(source_id,kind);
CREATE INDEX IF NOT EXISTS memory_graph_edges_target ON memory_graph_edges(target_id,kind);

CREATE TABLE IF NOT EXISTS memory_graph_communities (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  generated_name TEXT NOT NULL,
  custom_name TEXT
);
CREATE INDEX IF NOT EXISTS memory_graph_communities_owner ON memory_graph_communities(scope,owner_id);
CREATE TABLE IF NOT EXISTS memory_graph_members (
  memory_id TEXT PRIMARY KEY REFERENCES scoped_memories(id) ON DELETE CASCADE,
  community_id TEXT NOT NULL REFERENCES memory_graph_communities(id) ON DELETE CASCADE
);

INSERT OR IGNORE INTO memory_graph_dirty(scope,owner_id)
SELECT scope,owner_id FROM scoped_memories GROUP BY scope,owner_id;

CREATE TRIGGER IF NOT EXISTS memory_graph_add AFTER INSERT ON scoped_memories BEGIN
  INSERT INTO memory_graph_dirty(scope,owner_id) VALUES(NEW.scope,NEW.owner_id)
  ON CONFLICT(scope,owner_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER IF NOT EXISTS memory_graph_delete AFTER DELETE ON scoped_memories BEGIN
  INSERT INTO memory_graph_dirty(scope,owner_id) VALUES(OLD.scope,OLD.owner_id)
  ON CONFLICT(scope,owner_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER IF NOT EXISTS memory_graph_edit AFTER UPDATE OF text, scope, owner_id, archived_at,
  expires_at, supersedes_id, superseded_by_id, sources_json, evidence_json, condition_note ON scoped_memories BEGIN
  INSERT INTO memory_graph_dirty(scope,owner_id) VALUES(OLD.scope,OLD.owner_id)
  ON CONFLICT(scope,owner_id) DO UPDATE SET version=version+1;
  INSERT INTO memory_graph_dirty(scope,owner_id) SELECT NEW.scope,NEW.owner_id
  WHERE OLD.scope<>NEW.scope OR OLD.owner_id<>NEW.owner_id
  ON CONFLICT(scope,owner_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER IF NOT EXISTS memory_graph_vector_add AFTER INSERT ON memory_embeddings BEGIN
  INSERT INTO memory_graph_dirty(scope,owner_id)
  SELECT scope,owner_id FROM scoped_memories WHERE id=NEW.memory_id
  ON CONFLICT(scope,owner_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER IF NOT EXISTS memory_graph_vector_delete AFTER DELETE ON memory_embeddings BEGIN
  INSERT INTO memory_graph_dirty(scope,owner_id)
  SELECT scope,owner_id FROM scoped_memories WHERE id=OLD.memory_id
  ON CONFLICT(scope,owner_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER IF NOT EXISTS memory_graph_observation_add AFTER INSERT ON memory_recall_observations
WHEN NEW.used_at IS NOT NULL BEGIN
  INSERT INTO memory_graph_dirty(scope,owner_id)
  SELECT scope,owner_id FROM scoped_memories WHERE id=NEW.memory_id
  ON CONFLICT(scope,owner_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER IF NOT EXISTS memory_graph_observation_use AFTER UPDATE OF used_at ON memory_recall_observations
WHEN OLD.used_at IS NOT NEW.used_at BEGIN
  INSERT INTO memory_graph_dirty(scope,owner_id)
  SELECT scope,owner_id FROM scoped_memories WHERE id=NEW.memory_id
  ON CONFLICT(scope,owner_id) DO UPDATE SET version=version+1;
END;
CREATE INDEX IF NOT EXISTS memory_graph_page ON scoped_memories(scope,owner_id,id);
