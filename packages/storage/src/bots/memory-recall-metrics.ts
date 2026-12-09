import type { DatabaseSync } from "node:sqlite";
import type { MemoryOwner, MemoryRecallSnapshot } from "@pibot/protocol-base";
import { transaction } from "../database/database.ts";

export interface RecallMemory extends MemoryOwner {
  id: string;
  updatedAt: string;
}

/** A durable run/id pair prevents prompt refreshes and resumed runs inflating the totals. */
export function recordRecallInjection(
  db: DatabaseSync,
  runId: string,
  botId: string,
  notes: readonly RecallMemory[],
  at: string,
): string[] {
  return transaction(db, () => {
    if (
      !db
        .prepare("SELECT 1 FROM runs WHERE id=? AND bot_id=? AND status='running'")
        .get(runId, botId)
    )
      return [];
    const existing = db.prepare(
      "SELECT 1 FROM memory_recall_observations WHERE run_id=? AND memory_id=?",
    );
    const insert = db.prepare(`INSERT INTO memory_recall_observations
      (run_id,memory_id,memory_updated_at,injected_at)
      SELECT ?,id,updated_at,? FROM scoped_memories
      WHERE id=? AND scope=? AND owner_id=? AND updated_at=? AND (expires_at IS NULL OR expires_at>?)
      ON CONFLICT(run_id,memory_id) DO UPDATE SET memory_updated_at=excluded.memory_updated_at`);
    const total =
      db.prepare(`INSERT INTO memory_recall_metrics(memory_id,injected_count,measured_since)
      VALUES(?,1,?) ON CONFLICT(memory_id) DO UPDATE SET injected_count=injected_count+1`);
    const recorded: string[] = [];
    for (const note of notes.slice(0, 200)) {
      const seen = !!existing.get(runId, note.id);
      if (!insert.run(runId, at, note.id, note.scope, note.ownerId, note.updatedAt, at).changes)
        continue;
      if (!seen) total.run(note.id, at);
      recorded.push(note.id);
    }
    return recorded;
  });
}

export function recordRecallUsed(
  db: DatabaseSync,
  runId: string,
  note: RecallMemory,
  at: string,
): boolean {
  return transaction(db, () => {
    const row = db
      .prepare(`UPDATE memory_recall_observations SET used_at=?
      WHERE run_id=? AND memory_id=? AND memory_updated_at=? AND used_at IS NULL
      AND EXISTS(SELECT 1 FROM scoped_memories m WHERE m.id=memory_id
        AND m.scope=? AND m.owner_id=? AND m.updated_at=? AND (m.expires_at IS NULL OR m.expires_at>?))
      RETURNING memory_id`)
      .get(at, runId, note.id, note.updatedAt, note.scope, note.ownerId, note.updatedAt, at);
    if (!row) return false;
    db.prepare(`UPDATE memory_recall_metrics SET used_count=used_count+1,
      last_used_at=CASE WHEN last_used_at IS NULL OR last_used_at<? THEN ? ELSE last_used_at END
      WHERE memory_id=?`).run(at, at, note.id);
    return true;
  });
}

export interface MemoryFeedbackDelta {
  applied?: number;
  positive?: number;
  negative?: number;
}

/** Records cheap per-note feedback counters (applied, positive, negative; never content). */
export function recordMemoryFeedback(
  db: DatabaseSync,
  memoryIds: readonly string[],
  delta: MemoryFeedbackDelta,
  at: string,
): number {
  const applied = Math.max(0, Math.trunc(delta.applied ?? 0));
  const positive = Math.max(0, Math.trunc(delta.positive ?? 0));
  const negative = Math.max(0, Math.trunc(delta.negative ?? 0));
  if (!applied && !positive && !negative) return 0;
  const ids = [...new Set(memoryIds.slice(0, 200))].filter((id) => /^[a-f0-9-]{36}$/i.test(id));
  if (!ids.length) return 0;
  return transaction(db, () => {
    const stmt = db.prepare(`INSERT INTO memory_recall_metrics
      (memory_id,injected_count,used_count,measured_since,applied_count,positive_count,negative_count)
      SELECT id,0,0,?,?,?,? FROM scoped_memories WHERE id=?
      ON CONFLICT(memory_id) DO UPDATE SET
        applied_count=COALESCE(applied_count,0)+?,
        positive_count=COALESCE(positive_count,0)+?,
        negative_count=COALESCE(negative_count,0)+?`);
    let updated = 0;
    for (const id of ids) {
      if (stmt.run(at, applied, positive, negative, id, applied, positive, negative).changes)
        updated++;
    }
    return updated;
  });
}

/** Records run-level outcome feedback for every memory note observed as injected/used in that run. */
export function recordRunRecallFeedback(
  db: DatabaseSync,
  runId: string,
  outcome: { succeeded: boolean; retried?: boolean; corrected?: boolean },
  at: string,
): number {
  if (!/^[a-f0-9-]{36}$/i.test(runId)) return 0;
  const rows = db
    .prepare(
      "SELECT memory_id AS id, used_at AS usedAt FROM memory_recall_observations WHERE run_id=? LIMIT 200",
    )
    .all(runId);
  if (!rows.length) return 0;
  const usedIds = rows.filter((row) => row.usedAt != null).map((row) => String(row.id));
  const targetIds = usedIds.length ? usedIds : rows.map((row) => String(row.id));
  const positive = outcome.succeeded && !outcome.retried && !outcome.corrected ? 1 : 0;
  const negative = !outcome.succeeded || outcome.retried || outcome.corrected ? 1 : 0;
  return recordMemoryFeedback(
    db,
    targetIds,
    { applied: usedIds.length ? 1 : 0, positive, negative },
    at,
  );
}

/** Owner clauses and IDs both come from the capability's current visibility check. */
export function memoryRecallSnapshot(
  db: DatabaseSync,
  owners: readonly MemoryOwner[],
  ids: readonly string[],
  signal: AbortSignal,
): MemoryRecallSnapshot[] {
  signal.throwIfAborted();
  const selected = [...new Set(ids.slice(0, 200))].filter((id) => /^[a-f0-9-]{36}$/i.test(id));
  if (!owners.length || !selected.length) return [];
  const rows = db
    .prepare(`SELECT m.id AS memoryId,r.injected_count AS injectedCount,
    r.used_count AS usedCount,r.last_used_at AS lastUsedAt,r.measured_since AS measuredSince,
    r.applied_count AS appliedCount,r.positive_count AS positiveCount,r.negative_count AS negativeCount
    FROM scoped_memories m LEFT JOIN memory_recall_metrics r ON r.memory_id=m.id
    WHERE m.id IN (${selected.map(() => "?").join(",")})
      AND (${owners.map(() => "(m.scope=? AND m.owner_id=?)").join(" OR ")})
      AND m.archived_at IS NULL AND (m.expires_at IS NULL OR m.expires_at>?) LIMIT 200`)
    .all(
      ...selected,
      ...owners.flatMap((owner) => [owner.scope, owner.ownerId]),
      new Date().toISOString(),
    );
  signal.throwIfAborted();
  return rows.map((row) => ({
    memoryId: String(row.memoryId),
    injectedCount: row.injectedCount == null ? null : Number(row.injectedCount),
    usedCount: row.usedCount == null ? null : Number(row.usedCount),
    lastUsedAt: row.lastUsedAt == null ? null : String(row.lastUsedAt),
    measuredSince: row.measuredSince == null ? null : String(row.measuredSince),
    appliedCount: row.appliedCount == null ? null : Number(row.appliedCount),
    positiveCount: row.positiveCount == null ? null : Number(row.positiveCount),
    negativeCount: row.negativeCount == null ? null : Number(row.negativeCount),
  }));
}

/**
 * Reference notes injected into at least `min` runs since `since`, most often first: candidates to
 * become resident. Each run counts once, so a long conversation cannot promote a note alone.
 */
export function frequentReferenceIds(
  db: DatabaseSync,
  owner: MemoryOwner,
  since: string,
  min: number,
  limit: number,
): string[] {
  return db
    .prepare(`SELECT o.memory_id AS id,COUNT(*) AS runs FROM memory_recall_observations o
      JOIN scoped_memories m ON m.id=o.memory_id
      WHERE m.scope=? AND m.owner_id=? AND m.archived_at IS NULL AND m.layer IS NOT NULL
        AND o.injected_at>=?
      GROUP BY o.memory_id HAVING COUNT(*)>=? ORDER BY runs DESC,o.memory_id LIMIT ?`)
    .all(owner.scope, owner.ownerId, since, min, limit)
    .map((row) => String(row.id));
}

/**
 * Reference notes nobody changed, confirmed or recalled since `before`, oldest use first; a note
 * already offered for deletion in that time is not offered again.
 */
export function staleReferenceIds(
  db: DatabaseSync,
  owner: MemoryOwner,
  before: string,
  limit: number,
): string[] {
  return db
    .prepare(`SELECT m.id FROM scoped_memories m LEFT JOIN memory_recall_metrics r ON r.memory_id=m.id
      WHERE m.scope=? AND m.owner_id=? AND m.archived_at IS NULL AND m.layer IS NOT NULL
        AND max(m.updated_at,COALESCE(m.confirmed_at,''),COALESCE(m.last_used_at,''),
          COALESCE(r.last_used_at,''))<?
        AND NOT EXISTS(SELECT 1 FROM scoped_memory_proposals p WHERE p.memory_id=m.id
          AND p.action='remove' AND p.created_at>=?)
      ORDER BY COALESCE(r.last_used_at,m.last_used_at,m.created_at),m.id LIMIT ?`)
    .all(owner.scope, owner.ownerId, before, before, limit)
    .map((row) => String(row.id));
}
