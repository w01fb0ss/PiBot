-- pibot:compatible
-- Optional IM conversation target for delivering completed routine results.
-- Nullable with a NULL default so older builds can open and use the database safely.

ALTER TABLE routines ADD COLUMN im_delivery TEXT DEFAULT NULL CHECK(im_delivery IS NULL OR json_valid(im_delivery));
