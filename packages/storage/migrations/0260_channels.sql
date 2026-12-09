-- pibot:compatible
-- Messaging apps (Telegram, Feishu, DingTalk, WeCom, Slack, Discord). Credentials live in the
-- secret store, keyed by account id; message text is never stored here, only ids needed to route
-- replies and drop duplicates.
CREATE TABLE IF NOT EXISTS channel_accounts (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL CHECK (platform IN ('telegram','feishu','dingtalk','wecom','slack','discord')),
  label TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  -- Platform cursor for catching up after a restart (e.g. Telegram update offset).
  cursor TEXT,
  created_at TEXT NOT NULL
);
-- One Pi per platform.
CREATE UNIQUE INDEX IF NOT EXISTS channel_accounts_platform ON channel_accounts(platform);
CREATE TABLE IF NOT EXISTS channel_people (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES channel_accounts(id) ON DELETE CASCADE,
  platform_user_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','authorized')),
  -- JSON array of targets, NULL for every Bot and group.
  allowed TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (account_id, platform_user_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS channel_people_owner ON channel_people(account_id) WHERE role = 'owner';
CREATE TABLE IF NOT EXISTS channel_pairings (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES channel_accounts(id) ON DELETE CASCADE,
  platform_user_id TEXT NOT NULL,
  platform_chat_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  code TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','authorized')),
  expires_at TEXT NOT NULL,
  UNIQUE (account_id, platform_user_id)
);
CREATE TABLE IF NOT EXISTS channel_conversations (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES channel_accounts(id) ON DELETE CASCADE,
  platform_chat_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('dm','group')),
  title TEXT NOT NULL,
  person_id TEXT REFERENCES channel_people(id) ON DELETE SET NULL,
  -- JSON target or NULL.
  target TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending','active','blocked')),
  directors TEXT NOT NULL DEFAULT '[]',
  last_message_at TEXT,
  UNIQUE (account_id, platform_chat_id)
);
CREATE INDEX IF NOT EXISTS channel_conversations_page ON channel_conversations(account_id, id);
-- Which Pi Bot conversation a platform chat (or one topic/thread in it) talks to, per target.
CREATE TABLE IF NOT EXISTS channel_threads (
  channel_conversation_id TEXT NOT NULL REFERENCES channel_conversations(id) ON DELETE CASCADE,
  -- '' for the chat itself, otherwise the platform's topic or thread id.
  topic TEXT NOT NULL,
  -- JSON target.
  target TEXT NOT NULL,
  pibot_conversation_id TEXT NOT NULL,
  person_id TEXT REFERENCES channel_people(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (channel_conversation_id, topic, target)
);
CREATE INDEX IF NOT EXISTS channel_threads_pibot ON channel_threads(pibot_conversation_id);
-- Platform message id <-> Pi Bot message/run, so a quote-reply finds who wrote the quoted message.
CREATE TABLE IF NOT EXISTS channel_messages (
  channel_conversation_id TEXT NOT NULL REFERENCES channel_conversations(id) ON DELETE CASCADE,
  platform_message_id TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('in','out')),
  pibot_conversation_id TEXT,
  run_id TEXT,
  -- JSON target that wrote (out) or was addressed (in).
  target TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (channel_conversation_id, platform_message_id)
);
CREATE INDEX IF NOT EXISTS channel_messages_age ON channel_messages(created_at);
-- Approval cards sent to the owner, so they are updated when the approval is handled elsewhere.
CREATE TABLE IF NOT EXISTS channel_approval_cards (
  approval_id TEXT NOT NULL,
  channel_conversation_id TEXT NOT NULL REFERENCES channel_conversations(id) ON DELETE CASCADE,
  platform_message_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (approval_id, channel_conversation_id)
);
CREATE TABLE IF NOT EXISTS channel_aliases (
  alias TEXT PRIMARY KEY,
  target TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS channel_aliases_target ON channel_aliases(target);
CREATE TABLE IF NOT EXISTS channel_settings (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  notify TEXT NOT NULL
);
