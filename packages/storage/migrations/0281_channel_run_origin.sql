-- pibot:compatible
-- Keep the original origin enum readable by older builds; the new column identifies a messaging app.
ALTER TABLE runs ADD COLUMN origin_channel TEXT;
ALTER TABLE audit_log ADD COLUMN origin_channel TEXT;

-- Correct existing direct IM turns with trusted channel message provenance. A Bot dispatch,
-- routine, or desktop/phone answer without channel provenance keeps its own origin.
WITH channel_runs AS (
  SELECT r.id, json_extract(m.usage,'$.channel.platform') AS platform
  FROM runs r JOIN messages m ON m.id=r.user_message_id
  WHERE (r.origin IS NULL OR r.origin='desktop') AND r.automatic=0
    AND m.role='user' AND json_extract(m.usage,'$.inputOrigin')='channel'
    AND json_extract(m.usage,'$.channel.platform') IN ('telegram','feishu','dingtalk','wecom','slack','discord')
)
UPDATE runs SET origin='webhook', origin_channel=(SELECT platform FROM channel_runs WHERE id=runs.id),
  origin_device_id=NULL, origin_label=NULL, origin_bot_id=NULL, origin_routine_id=NULL
  WHERE id IN (SELECT id FROM channel_runs);

-- Automatic/system run actions inherit the run origin in the audit resolver. User actions may
-- actually have happened on the desktop (e.g. an approval answer), so leave those untouched.
UPDATE audit_log SET origin='webhook',
  origin_channel=(SELECT origin_channel FROM runs WHERE id=audit_log.run_id),
  origin_device_id=NULL, origin_label=NULL, origin_bot_id=NULL, origin_routine_id=NULL
WHERE origin='desktop' AND json_extract(detail,'$.actor') IN ('automatic','system')
  AND run_id IN (SELECT id FROM runs WHERE origin_channel IS NOT NULL);
