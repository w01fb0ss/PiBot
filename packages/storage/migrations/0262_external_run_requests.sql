-- pibot:compatible
ALTER TABLE runs ADD COLUMN external_request INTEGER DEFAULT 0 CHECK (external_request IN (0,1));

-- Existing channel turns and their continuations keep the same execution boundary after upgrade.
WITH RECURSIVE external_runs(id) AS (
  SELECT r.id FROM runs r JOIN messages m ON m.id=r.user_message_id
    WHERE json_extract(m.usage,'$.inputOrigin')='channel'
      AND json_extract(m.usage,'$.channel.role')='authorized'
  UNION
  SELECT r.id FROM runs r JOIN external_runs e ON r.parent_run_id=e.id
  UNION
  SELECT r.run_id FROM run_recovery r JOIN external_runs e
    ON r.resumed_from=e.id OR r.root_run_id=e.id
)
UPDATE runs SET external_request=1 WHERE id IN (SELECT id FROM external_runs);
