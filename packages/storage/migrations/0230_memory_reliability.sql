-- pibot:compatible
-- Add memory type, source, evidence refs, confidence, supersedes lineage, permission suggestion
-- and cheap feedback counters without breaking earlier releases.
ALTER TABLE scoped_memories ADD COLUMN memory_type TEXT CHECK(memory_type IN ('preference','semantic','episodic','procedural','constraint'));
ALTER TABLE scoped_memories ADD COLUMN source TEXT CHECK(source IN ('explicit','inferred','execution','dream'));
ALTER TABLE scoped_memories ADD COLUMN evidence_json TEXT CHECK(evidence_json IS NULL OR json_valid(evidence_json));
ALTER TABLE scoped_memories ADD COLUMN confidence REAL CHECK(confidence IS NULL OR (confidence >= 0 AND confidence <= 1));
ALTER TABLE scoped_memories ADD COLUMN supersedes_id TEXT;
ALTER TABLE scoped_memories ADD COLUMN superseded_by_id TEXT;
ALTER TABLE scoped_memories ADD COLUMN condition_note TEXT;

ALTER TABLE scoped_memory_proposals ADD COLUMN memory_type TEXT CHECK(memory_type IN ('preference','semantic','episodic','procedural','constraint'));
ALTER TABLE scoped_memory_proposals ADD COLUMN source TEXT CHECK(source IN ('explicit','inferred','execution','dream'));
ALTER TABLE scoped_memory_proposals ADD COLUMN evidence_json TEXT CHECK(evidence_json IS NULL OR json_valid(evidence_json));
ALTER TABLE scoped_memory_proposals ADD COLUMN confidence REAL CHECK(confidence IS NULL OR (confidence >= 0 AND confidence <= 1));
ALTER TABLE scoped_memory_proposals ADD COLUMN supersedes_id TEXT;
ALTER TABLE scoped_memory_proposals ADD COLUMN permission_suggestion TEXT;

ALTER TABLE memory_recall_metrics ADD COLUMN applied_count INTEGER DEFAULT 0 CHECK(applied_count IS NULL OR applied_count >= 0);
ALTER TABLE memory_recall_metrics ADD COLUMN positive_count INTEGER DEFAULT 0 CHECK(positive_count IS NULL OR positive_count >= 0);
ALTER TABLE memory_recall_metrics ADD COLUMN negative_count INTEGER DEFAULT 0 CHECK(negative_count IS NULL OR negative_count >= 0);

-- Lossless backfill for existing notes:
-- about_you -> preference, how_to -> procedural, work/decisions -> semantic (preserving expires_at).
UPDATE scoped_memories
SET memory_type = CASE
      WHEN category = 'about_you' OR kind = 'preference' THEN 'preference'
      WHEN category = 'how_to' OR kind = 'method' THEN 'procedural'
      ELSE 'semantic'
    END,
    source = CASE WHEN confirmed_at IS NOT NULL THEN 'explicit' ELSE 'inferred' END,
    confidence = CASE WHEN confirmed_at IS NOT NULL THEN 0.9 ELSE 0.5 END,
    evidence_json = CASE
      WHEN source_message_id IS NOT NULL THEN json_array(json_object('kind', 'message', 'id', source_message_id))
      ELSE '[]'
    END
WHERE memory_type IS NULL;

CREATE INDEX IF NOT EXISTS scoped_memories_type ON scoped_memories(scope, owner_id, memory_type) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS scoped_memories_supersedes ON scoped_memories(supersedes_id) WHERE supersedes_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS scoped_memories_superseded_by ON scoped_memories(superseded_by_id) WHERE superseded_by_id IS NOT NULL;
