-- pibot:compatible
-- Whether an IM approval card offered "always allow", so only an offered press or numbered reply
-- can remember. Older cards default to not offered; older builds keep inserting without it.
ALTER TABLE channel_approval_cards ADD COLUMN can_remember INTEGER NOT NULL DEFAULT 0
  CHECK(can_remember IN (0,1));
