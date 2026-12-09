-- pibot:compatible
-- Routine permissions simplification: per-routine auto-approve toggle, first-run trial tracking,
-- blocked unanswered approval steps, and single-step rerun linkage.
-- Every added column is nullable with a NULL default so older builds can open and use the database safely.

ALTER TABLE routines ADD COLUMN auto_approve INTEGER DEFAULT NULL CHECK(auto_approve IS NULL OR auto_approve IN (0,1));
ALTER TABLE routines ADD COLUMN auto_approve_at TEXT DEFAULT NULL;
ALTER TABLE routines ADD COLUMN auto_approve_windows_ack INTEGER DEFAULT NULL CHECK(auto_approve_windows_ack IS NULL OR auto_approve_windows_ack IN (0,1));
ALTER TABLE routines ADD COLUMN trial_completed_at TEXT DEFAULT NULL;

ALTER TABLE routine_runs ADD COLUMN is_first_run INTEGER DEFAULT NULL CHECK(is_first_run IS NULL OR is_first_run IN (0,1));
ALTER TABLE routine_runs ADD COLUMN trial_promoted_at TEXT DEFAULT NULL;
ALTER TABLE routine_runs ADD COLUMN blocked_steps TEXT DEFAULT NULL CHECK(blocked_steps IS NULL OR json_valid(blocked_steps));
ALTER TABLE routine_runs ADD COLUMN non_rememberable_ops TEXT DEFAULT NULL CHECK(non_rememberable_ops IS NULL OR json_valid(non_rememberable_ops));
ALTER TABLE routine_runs ADD COLUMN rerun_of TEXT DEFAULT NULL;
ALTER TABLE routine_runs ADD COLUMN rerun_step_id TEXT DEFAULT NULL;

-- Existing routines that already completed at least one run are not treated as newly created trials.
UPDATE routines
SET trial_completed_at = COALESCE(
  (
    SELECT MAX(COALESCE(finished_at, created_at))
    FROM routine_runs
    WHERE routine_id = routines.id
      AND status IN ('done', 'failed', 'cancelled', 'timeout')
  ),
  updated_at
)
WHERE trial_completed_at IS NULL
  AND EXISTS (
    SELECT 1
    FROM routine_runs
    WHERE routine_id = routines.id
      AND status IN ('done', 'failed', 'cancelled', 'timeout')
  );
