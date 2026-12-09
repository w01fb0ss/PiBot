-- pibot:compatible
-- A private IM topic needs its own group cycle and task threads. Keep only the binding here;
-- normal group, run and conversation tables hold the execution state.
CREATE TABLE IF NOT EXISTS channel_group_scopes (
  group_id TEXT PRIMARY KEY REFERENCES groups(id) ON DELETE CASCADE,
  source_group_id TEXT REFERENCES groups(id) ON DELETE SET NULL,
  channel_conversation_id TEXT REFERENCES channel_conversations(id) ON DELETE SET NULL,
  person_id TEXT REFERENCES channel_people(id) ON DELETE SET NULL,
  topic TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))
);
CREATE UNIQUE INDEX IF NOT EXISTS channel_group_scopes_active
  ON channel_group_scopes(source_group_id,channel_conversation_id,person_id,topic) WHERE active=1;
CREATE INDEX IF NOT EXISTS channel_guest_topics_conversation
  ON channel_guest_topics(pibot_conversation_id);

-- Existing runs cannot pick up a newly granted roster or return to a previously revoked one.
CREATE TRIGGER IF NOT EXISTS channel_group_scopes_added_member AFTER INSERT ON group_members
BEGIN
  UPDATE channel_group_scopes SET active=0 WHERE source_group_id=NEW.group_id AND active=1;
END;
CREATE TRIGGER IF NOT EXISTS channel_group_scopes_changed_member AFTER UPDATE OF left_at ON group_members
WHEN OLD.left_at IS NOT NEW.left_at
BEGIN
  UPDATE channel_group_scopes SET active=0 WHERE source_group_id=NEW.group_id AND active=1;
END;
CREATE TRIGGER IF NOT EXISTS channel_group_scopes_deleted_member AFTER DELETE ON group_members
BEGIN
  UPDATE channel_group_scopes SET active=0 WHERE source_group_id=OLD.group_id AND active=1;
END;
CREATE TRIGGER IF NOT EXISTS channel_group_scopes_changed_group AFTER UPDATE OF coordinator_bot_id, archived_at ON groups
WHEN OLD.coordinator_bot_id IS NOT NEW.coordinator_bot_id OR OLD.archived_at IS NOT NEW.archived_at
BEGIN
  UPDATE channel_group_scopes SET active=0 WHERE source_group_id=NEW.id AND active=1;
END;
CREATE TRIGGER IF NOT EXISTS channel_group_scopes_changed_person AFTER UPDATE OF role, allowed ON channel_people
WHEN OLD.role IS NOT NEW.role OR OLD.allowed IS NOT NEW.allowed
BEGIN
  UPDATE channel_group_scopes SET active=0 WHERE person_id=NEW.id AND active=1;
END;
