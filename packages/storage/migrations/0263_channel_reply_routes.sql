-- pibot:compatible
-- A reply route belongs to one admitted message, never to the active topic of a group.
CREATE TABLE IF NOT EXISTS channel_reply_routes (
  user_message_id TEXT PRIMARY KEY,
  root_run_id TEXT NOT NULL UNIQUE,
  channel_conversation_id TEXT NOT NULL,
  platform_message_id TEXT NOT NULL,
  person_id TEXT NOT NULL,
  platform_account_id TEXT,
  topic TEXT NOT NULL DEFAULT '',
  target TEXT NOT NULL,
  unlabelled_bot_id TEXT,
  FOREIGN KEY (channel_conversation_id, platform_message_id)
    REFERENCES channel_messages(channel_conversation_id, platform_message_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS channel_reply_routes_source
  ON channel_reply_routes(channel_conversation_id, platform_message_id);
CREATE INDEX IF NOT EXISTS pi_dispatches_target_run
  ON pi_dispatches(target_run_id) WHERE target_run_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS channel_guest_topics (
  channel_conversation_id TEXT NOT NULL REFERENCES channel_conversations(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES channel_people(id) ON DELETE CASCADE,
  topic TEXT NOT NULL DEFAULT '',
  target TEXT NOT NULL,
  pibot_conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  PRIMARY KEY (channel_conversation_id, person_id, topic, target)
);
