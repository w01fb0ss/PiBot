-- pibot:compatible
-- Keep the original attachment readable even when its automatic preview fails.
ALTER TABLE attachments ADD COLUMN extraction_warning TEXT;
