-- pibot:compatible
-- A selection belongs to a conversation and its speaker, not the shared group mapping.
CREATE TABLE IF NOT EXISTS channel_selected_targets (
  channel_conversation_id TEXT NOT NULL REFERENCES channel_conversations(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES channel_people(id) ON DELETE CASCADE,
  target TEXT NOT NULL,
  PRIMARY KEY (channel_conversation_id, person_id)
);
CREATE INDEX IF NOT EXISTS channel_selected_targets_person ON channel_selected_targets(person_id);
