-- pibot:compatible
-- Partial indexes for reads that walked whole tables to find a handful of rows. Measured on a
-- copy of a 527 MB database (3,193 runs, 53k tool records, 90k budget events) on an Intel Mac
-- under memory pressure, where the file cache is often cold and a full scan blocks the brain's
-- only thread for seconds. Building all four reads those tables once: 1.3-1.8 s each on a cold
-- copy (5-6 s together, about what one launch's recovery scans cost before), under 1 s warm.

-- Replies still waiting on the person's answer, for the inbox badge and list. The query walked
-- every run and parsed each reply's usage JSON: `inbox.counts` 115-180 ms warm and 1.3 s cold,
-- on every inbox change; with this index 15 ms (its question part 100 ms -> 4 ms). The predicate
-- repeats the query's own terms so SQLite can choose it.
CREATE INDEX IF NOT EXISTS messages_pending_user_question
  ON messages(conversation_id)
  WHERE role='assistant' AND status='done'
    AND json_extract(usage,'$.executionPause.reason')='needs_user';

-- Startup recovery looks for unfinished tool records, unsettled model charges and checkpoints
-- caught mid-dispatch. Each was a full scan, 1.3-2.3 s cold, adding up to most of the 2.8 s
-- `local_service` phase and the stalls logged right after a launch; each is under 1 ms indexed.
CREATE INDEX IF NOT EXISTS tool_calls_open
  ON tool_calls(message_id) WHERE status IN ('pending','running');
CREATE INDEX IF NOT EXISTS budget_events_unsettled_model
  ON budget_events(root_run_id) WHERE kind='model' AND settled=0;
CREATE INDEX IF NOT EXISTS execution_checkpoints_dispatch
  ON execution_checkpoints(run_id) WHERE json_extract(checkpoint_json,'$.phase')='dispatch';
