-- pibot:compatible
-- Run and message retention can remove relationship evidence independently of the note.
CREATE TRIGGER IF NOT EXISTS memory_graph_observation_delete AFTER DELETE ON memory_recall_observations
WHEN OLD.used_at IS NOT NULL BEGIN
  INSERT INTO memory_graph_dirty(scope,owner_id)
  SELECT scope,owner_id FROM scoped_memories WHERE id=OLD.memory_id
  ON CONFLICT(scope,owner_id) DO UPDATE SET version=version+1;
END;

CREATE TRIGGER IF NOT EXISTS memory_graph_message_removed AFTER UPDATE OF source_message_id ON scoped_memories
WHEN OLD.source_message_id IS NOT NEW.source_message_id BEGIN
  INSERT INTO memory_graph_dirty(scope,owner_id) VALUES(NEW.scope,NEW.owner_id)
  ON CONFLICT(scope,owner_id) DO UPDATE SET version=version+1;
END;
