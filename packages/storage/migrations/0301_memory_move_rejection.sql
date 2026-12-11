-- pibot:compatible
-- Why a declined move into a Bot's memory was declined. 'person': the person chose not to move it
-- (or undid the move), so it is never offered again. 'error': confirming it failed, so a
-- person-started 整理归位 may offer it once more. 'error' can be written while the row is still
-- pending, so a decline after a failed confirmation still counts as an error. NULL (any other
-- row, or a decline written by an older build) is treated as the person's decision. The previous
-- release never reads or writes the column.
ALTER TABLE scoped_memory_proposals ADD COLUMN move_rejected_by TEXT
  CHECK(move_rejected_by IS NULL OR move_rejected_by IN ('person','error'));

-- Declined moves recorded before this column. The person's decline and undo both write a
-- memory_rejected audit entry for the proposal in the same transaction, so a declined move
-- without one was not the person's choice. Retention cleanup only deletes the oldest audit
-- entries: when the log no longer reaches back to the proposal's creation, a missing entry
-- proves nothing and the row stays the person's decision. Only unclassified rows change, so
-- running this again changes nothing.
UPDATE scoped_memory_proposals SET move_rejected_by = CASE
    WHEN EXISTS (
      SELECT 1 FROM audit_log a
      WHERE a.kind = 'memory.changed'
        AND json_extract(a.detail, '$.reasonCode') = 'memory_rejected'
        AND json_extract(a.detail, '$.memoryProposalId') = scoped_memory_proposals.id
    ) THEN 'person'
    WHEN created_at >= (SELECT MIN(at) FROM audit_log) THEN 'error'
    ELSE 'person'
  END
WHERE status = 'rejected' AND move_rejected_by IS NULL
  AND scope = 'user' AND owner_id = 'user' AND action = 'remove'
  AND (move_target_bot_id IS NOT NULL
    OR id IN (SELECT removal_id FROM memory_scope_moves));
