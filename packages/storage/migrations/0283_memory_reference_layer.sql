-- pibot:compatible
-- Reference notes: stored and recalled like other notes, never resident and not counted by the
-- 100-note / 8,000-character resident cap. NULL keeps every existing row (and every row an older
-- build writes) resident. The previous release ignores the column and reads reference notes as
-- ordinary notes; the triggers below live in the database, so its writes still see the new caps.
ALTER TABLE scoped_memories ADD COLUMN layer TEXT CHECK(layer IS NULL OR layer='reference');
CREATE INDEX IF NOT EXISTS scoped_memories_layer ON scoped_memories(scope,owner_id,layer) WHERE archived_at IS NULL;

-- Import results: how many of the batch's notes went to reference, and how many did not fit.
ALTER TABLE import_jobs ADD COLUMN reference_memories INTEGER NOT NULL DEFAULT 0;
ALTER TABLE import_jobs ADD COLUMN skipped_memories INTEGER NOT NULL DEFAULT 0;

DROP TRIGGER IF EXISTS scoped_memory_quota_insert;
DROP TRIGGER IF EXISTS scoped_memory_quota_update;
CREATE TRIGGER IF NOT EXISTS scoped_memory_quota_insert BEFORE INSERT ON scoped_memories
WHEN NEW.archived_at IS NULL AND NEW.layer IS NULL AND (
 (SELECT COUNT(*) FROM scoped_memories WHERE scope=NEW.scope AND owner_id=NEW.owner_id AND archived_at IS NULL AND layer IS NULL)>=100 OR
 (SELECT COALESCE(SUM(length(text)),0) FROM scoped_memories WHERE scope=NEW.scope AND owner_id=NEW.owner_id AND archived_at IS NULL AND layer IS NULL)+length(NEW.text)>8000)
BEGIN SELECT RAISE(ABORT,'Memory quota exceeded'); END;
CREATE TRIGGER IF NOT EXISTS scoped_memory_quota_update BEFORE UPDATE OF text,scope,owner_id,archived_at,layer ON scoped_memories
WHEN NEW.archived_at IS NULL AND NEW.layer IS NULL AND (OLD.archived_at IS NOT NULL OR OLD.layer IS NOT NULL OR NEW.scope<>OLD.scope OR NEW.owner_id<>OLD.owner_id OR length(NEW.text)>length(OLD.text)) AND (
 (SELECT COUNT(*) FROM scoped_memories WHERE scope=NEW.scope AND owner_id=NEW.owner_id AND archived_at IS NULL AND layer IS NULL AND id<>OLD.id)>=100 OR
 (SELECT COALESCE(SUM(length(text)),0) FROM scoped_memories WHERE scope=NEW.scope AND owner_id=NEW.owner_id AND archived_at IS NULL AND layer IS NULL AND id<>OLD.id)+length(NEW.text)>8000)
BEGIN SELECT RAISE(ABORT,'Memory quota exceeded'); END;

-- Reference cap (2,000 notes / 400,000 characters per owner, see memory-layer.ts).
CREATE TRIGGER IF NOT EXISTS scoped_memory_reference_quota_insert BEFORE INSERT ON scoped_memories
WHEN NEW.archived_at IS NULL AND NEW.layer='reference' AND (
 (SELECT COUNT(*) FROM scoped_memories WHERE scope=NEW.scope AND owner_id=NEW.owner_id AND archived_at IS NULL AND layer='reference')>=2000 OR
 (SELECT COALESCE(SUM(length(text)),0) FROM scoped_memories WHERE scope=NEW.scope AND owner_id=NEW.owner_id AND archived_at IS NULL AND layer='reference')+length(NEW.text)>400000)
BEGIN SELECT RAISE(ABORT,'Reference memory quota exceeded'); END;
CREATE TRIGGER IF NOT EXISTS scoped_memory_reference_quota_update BEFORE UPDATE OF text,scope,owner_id,archived_at,layer ON scoped_memories
WHEN NEW.archived_at IS NULL AND NEW.layer='reference' AND (OLD.archived_at IS NOT NULL OR OLD.layer IS NULL OR NEW.scope<>OLD.scope OR NEW.owner_id<>OLD.owner_id OR length(NEW.text)>length(OLD.text)) AND (
 (SELECT COUNT(*) FROM scoped_memories WHERE scope=NEW.scope AND owner_id=NEW.owner_id AND archived_at IS NULL AND layer='reference' AND id<>OLD.id)>=2000 OR
 (SELECT COALESCE(SUM(length(text)),0) FROM scoped_memories WHERE scope=NEW.scope AND owner_id=NEW.owner_id AND archived_at IS NULL AND layer='reference' AND id<>OLD.id)+length(NEW.text)>400000)
BEGIN SELECT RAISE(ABORT,'Reference memory quota exceeded'); END;
