-- pibot:compatible
-- Older cards did not record which buttons were offered; a new card is required for IM approval.
ALTER TABLE channel_approval_cards ADD COLUMN pibot_conversation_id TEXT DEFAULT NULL;
ALTER TABLE channel_approval_cards ADD COLUMN allow_run INTEGER NOT NULL DEFAULT 0
  CHECK(allow_run IN (0,1));
ALTER TABLE channel_approval_cards ADD COLUMN can_answer INTEGER NOT NULL DEFAULT 0
  CHECK(can_answer IN (0,1));

CREATE TABLE IF NOT EXISTS channel_pairing_replies (
  account_id TEXT NOT NULL REFERENCES channel_accounts(id) ON DELETE CASCADE,
  platform_user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, platform_user_id)
);
CREATE INDEX IF NOT EXISTS channel_pairing_replies_expiry ON channel_pairing_replies(expires_at);
