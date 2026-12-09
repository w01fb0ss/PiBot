-- pibot:compatible
-- Record who initiated each run and audit entry and from which device, client, routine or Bot.
-- Columns are nullable with NULL defaults so older builds can still open, read and write safely.
ALTER TABLE runs ADD COLUMN origin TEXT
  CHECK (origin IS NULL OR origin IN ('desktop','phone','editor_acp','routine','runner','bot','webhook','system'));
ALTER TABLE runs ADD COLUMN origin_device_id TEXT REFERENCES remote_devices(id) ON DELETE SET NULL;
ALTER TABLE runs ADD COLUMN origin_label TEXT;
ALTER TABLE runs ADD COLUMN origin_bot_id TEXT;
ALTER TABLE runs ADD COLUMN origin_routine_id TEXT;

CREATE INDEX IF NOT EXISTS runs_origin_created
  ON runs(origin, created_at, id) WHERE origin IS NOT NULL;

ALTER TABLE audit_log ADD COLUMN origin TEXT
  CHECK (origin IS NULL OR origin IN ('desktop','phone','editor_acp','routine','runner','bot','webhook','system'));
ALTER TABLE audit_log ADD COLUMN origin_device_id TEXT;
ALTER TABLE audit_log ADD COLUMN origin_label TEXT;
ALTER TABLE audit_log ADD COLUMN origin_bot_id TEXT;
ALTER TABLE audit_log ADD COLUMN origin_routine_id TEXT;

CREATE INDEX IF NOT EXISTS audit_log_origin_at
  ON audit_log(origin, at, id) WHERE origin IS NOT NULL;
