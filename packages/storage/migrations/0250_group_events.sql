-- pibot:compatible
CREATE TABLE IF NOT EXISTS group_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  cycle_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('completion','request','reply','decision','acceptance')),
  fact_id TEXT NOT NULL,
  run_id TEXT REFERENCES runs(id) ON DELETE CASCADE,
  launch_json TEXT,
  attention TEXT CHECK (attention IN ('interrupted','failed')),
  UNIQUE (kind, fact_id)
);
CREATE INDEX IF NOT EXISTS group_events_pending ON group_events(seq) WHERE attention IS NULL;
CREATE INDEX IF NOT EXISTS group_events_interrupted
  ON group_events(group_id, cycle_id, seq) WHERE attention='interrupted';
CREATE UNIQUE INDEX IF NOT EXISTS group_events_run ON group_events(run_id) WHERE run_id IS NOT NULL;

-- The completion source is committed with the task and its visible result.
CREATE TRIGGER IF NOT EXISTS group_events_completion AFTER UPDATE OF finished_run_id ON group_task_origins
WHEN OLD.finished_run_id IS NULL AND NEW.finished_run_id IS NOT NULL
BEGIN
  INSERT OR IGNORE INTO group_events (group_id, cycle_id, kind, fact_id)
    SELECT group_id, NEW.cycle_id, 'completion', NEW.task_id FROM group_tasks WHERE id=NEW.task_id;
END;

INSERT OR IGNORE INTO group_events (group_id, cycle_id, kind, fact_id)
  SELECT t.group_id, o.cycle_id, 'completion', t.id
  FROM group_task_origins o JOIN group_tasks t ON t.id=o.task_id
  WHERE t.status='done' AND o.finished_run_id IS NOT NULL AND o.wake_claimed=0
  ORDER BY t.rowid;

-- A reminder runs in the assigned task thread and closes via the completion path.
CREATE TRIGGER IF NOT EXISTS group_events_reply AFTER UPDATE OF status ON runs
WHEN NEW.status='done' AND OLD.status<>NEW.status AND NEW.group_id IS NOT NULL
  AND NEW.cycle_id IS NOT NULL AND NEW.parent_run_id=NEW.after_run_id
  AND NEW.trigger_key LIKE '%:ask_bot' AND EXISTS (
    SELECT 1 FROM runs parent WHERE parent.id=NEW.parent_run_id AND parent.task_id IS NEW.task_id
      AND NEW.user_message_id=COALESCE(parent.user_message_id,parent.message_id)
  )
BEGIN
  INSERT OR IGNORE INTO group_events (group_id, cycle_id, kind, fact_id)
    VALUES (NEW.group_id, NEW.cycle_id, 'reply', NEW.id);
END;

CREATE TRIGGER IF NOT EXISTS group_events_acceptance AFTER UPDATE OF result ON group_task_handoffs
WHEN OLD.result IS NULL AND NEW.result IS NOT NULL
BEGIN
  INSERT OR IGNORE INTO group_events (group_id, cycle_id, kind, fact_id)
    SELECT t.group_id, o.cycle_id, 'acceptance', NEW.task_id
    FROM group_tasks t JOIN group_task_origins o ON o.task_id=t.id WHERE t.id=NEW.task_id;
END;

-- Shutdown can mark an aborted run interrupted only after its drain. Keep its recipe
-- until that outcome is known so a claim before the first checkpoint can still be resumed.
CREATE TRIGGER IF NOT EXISTS group_events_release_launch AFTER UPDATE OF status ON runs
WHEN NEW.status IN ('done','error')
BEGIN
  UPDATE group_events SET launch_json=NULL WHERE run_id=NEW.id;
END;


-- Keep the event-to-run lineage for explicit recovery without holding the group queue.
CREATE TRIGGER IF NOT EXISTS group_events_attention AFTER UPDATE OF status, stop_reason ON runs
WHEN NEW.status='error' OR (NEW.status='aborted' AND NEW.stop_reason='interrupted')
BEGIN
  UPDATE group_events
    SET attention=CASE WHEN NEW.status='error' THEN 'failed' ELSE 'interrupted' END
    WHERE run_id=NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS group_events_resumed AFTER UPDATE OF status ON runs
WHEN NEW.status='done' AND NEW.stop_reason='stop'
BEGIN
  DELETE FROM group_events WHERE attention='interrupted'
    AND run_id IN (
      WITH RECURSIVE source(id) AS (
        SELECT resumed_from FROM run_recovery WHERE run_id=NEW.id
        UNION
        SELECT x.resumed_from FROM run_recovery x JOIN source s ON x.run_id=s.id
      )
      SELECT id FROM source
    );
END;

-- An explicit resume of the asked member owns the reply once it really completes.
CREATE TRIGGER IF NOT EXISTS group_events_resumed_reply AFTER UPDATE OF status ON runs
WHEN NEW.status='done' AND OLD.status<>NEW.status AND NEW.group_id IS NOT NULL
  AND NEW.cycle_id IS NOT NULL AND NEW.parent_run_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM run_recovery WHERE run_id=NEW.id AND resumed_from IS NOT NULL)
BEGIN
  INSERT OR IGNORE INTO group_events (group_id, cycle_id, kind, fact_id)
    SELECT NEW.group_id, NEW.cycle_id, 'reply', NEW.id
    WHERE EXISTS (
      WITH RECURSIVE source(id) AS (
        SELECT resumed_from FROM run_recovery WHERE run_id=NEW.id
        UNION
        SELECT x.resumed_from FROM run_recovery x JOIN source s ON x.run_id=s.id
      )
      SELECT 1 FROM source JOIN runs orig ON orig.id=source.id
      JOIN runs parent ON parent.id=orig.parent_run_id
      WHERE orig.trigger_key LIKE '%:ask_bot' AND orig.parent_run_id=orig.after_run_id
        AND orig.group_id=NEW.group_id AND orig.cycle_id=NEW.cycle_id
        AND orig.bot_id=NEW.bot_id AND orig.parent_run_id=NEW.parent_run_id
        AND parent.task_id IS orig.task_id
        AND orig.user_message_id=COALESCE(parent.user_message_id,parent.message_id)
    );
END;
