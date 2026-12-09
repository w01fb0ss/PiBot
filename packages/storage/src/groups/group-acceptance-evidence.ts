import type { DatabaseSync } from "node:sqlite";

export class GroupAcceptanceEvidenceRepo {
  constructor(private readonly db: DatabaseSync) {}

  /** The caller commits these links with the first handoff result. */
  bind(taskId: string, runId: string, criterionId: string, evidenceIds: readonly string[]) {
    const bind = this.db.prepare(
      `INSERT OR IGNORE INTO group_acceptance_evidence(task_id,run_id,criterion_id,evidence_id)
       SELECT t.id,r.id,?,e.id FROM group_tasks t JOIN runs r
         ON r.task_id=t.id AND r.group_id=t.group_id AND r.bot_id=t.assignee_bot_id
       JOIN delivery_evidence e ON e.run_id=r.id AND e.bot_id=r.bot_id
         AND e.conversation_id=r.conversation_id
       WHERE t.id=? AND r.id=? AND r.status='done' AND e.id=?`,
    );
    for (const evidenceId of evidenceIds) bind.run(criterionId, taskId, runId, evidenceId);
  }

  forAttempt(taskId: string, runId: string) {
    return this.db
      .prepare(
        `SELECT criterion_id AS criterionId,evidence_id AS evidenceId
         FROM group_acceptance_evidence WHERE task_id=? AND run_id=?
         ORDER BY criterion_id,evidence_id LIMIT 100`,
      )
      .all(taskId, runId)
      .map((row) => ({
        criterionId: String(row.criterionId),
        evidenceId: String(row.evidenceId),
      }));
  }
}
