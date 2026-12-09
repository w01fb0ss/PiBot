-- pibot:compatible
-- Keep run-bound proof links separate from the handoff JSON older clients read.
CREATE TABLE IF NOT EXISTS group_acceptance_evidence (
  task_id TEXT NOT NULL REFERENCES group_tasks(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  criterion_id TEXT NOT NULL,
  evidence_id TEXT NOT NULL REFERENCES delivery_evidence(id) ON DELETE CASCADE,
  PRIMARY KEY (task_id, run_id, criterion_id, evidence_id)
);

CREATE INDEX IF NOT EXISTS group_acceptance_evidence_run
  ON group_acceptance_evidence(run_id);
CREATE INDEX IF NOT EXISTS group_acceptance_evidence_source
  ON group_acceptance_evidence(evidence_id);
