-- pibot:compatible
-- The platform identity binds a saved cursor to the bot that produced it.
ALTER TABLE channel_accounts ADD COLUMN platform_account_id TEXT DEFAULT NULL;
