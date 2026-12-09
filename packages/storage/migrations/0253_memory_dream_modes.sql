-- pibot:compatible
CREATE TABLE IF NOT EXISTS memory_dream_modes (
  run_id TEXT PRIMARY KEY REFERENCES memory_dream_runs(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK(mode IN ('light','full')),
  changed_since TEXT,
  stage TEXT NOT NULL DEFAULT 'program' CHECK(stage IN ('program','reflection')),
  batch_limited INTEGER NOT NULL DEFAULT 0 CHECK(batch_limited IN (0,1))
);

CREATE INDEX IF NOT EXISTS scoped_memories_dream_changed
  ON scoped_memories(updated_at,id) WHERE archived_at IS NULL;

CREATE TABLE IF NOT EXISTS memory_dream_comparisons (
  proposal_id TEXT PRIMARY KEY REFERENCES scoped_memory_proposals(id) ON DELETE CASCADE,
  memory_id TEXT NOT NULL,
  memory_updated_at TEXT NOT NULL,
  comparison_id TEXT NOT NULL,
  comparison_updated_at TEXT NOT NULL,
  conflict INTEGER NOT NULL CHECK(conflict IN (0,1)),
  UNIQUE (memory_id,memory_updated_at,comparison_id,comparison_updated_at)
);

CREATE INDEX IF NOT EXISTS scoped_memories_dream_lineage
  ON scoped_memories(superseded_by_id,updated_at,id) WHERE superseded_by_id IS NOT NULL;
